import type { SignInDone } from '@seti/shared'
import type { Context } from 'hono'
import { currentPublicHost } from './access.js'
import { capabilityCache } from './capabilities.js'
import { fromDelegate } from './ea-guard.js'
import { errorText } from './error-text.js'
import { HttpError, ok } from './http.js'
import { auditMcp } from './mcp-actions.js'
import { MCP_CALLBACK_PATH, SIGN_IN_CALLBACK_PATHS } from './mcp-callback-address.js'
import { CALLBACK_PAGE_CSP, hopPage } from './mcp-direct-page.js'
import { browserOwner, type DirectOutcome, directSignIn } from './mcp-direct.js'
import { noteSignedIn } from './mcp-session-status.js'
import { clientKey, rateLimiter } from './rate-limit.js'
import {
  callbackResponse,
  failureShown,
  finishedResponse,
  refusal,
  SIGN_IN_FAILED,
  takeSignInDone,
} from './sign-in-finish.js'

const perClient = rateLimiter(30, 10 * 60_000)

async function record(outcome: DirectOutcome): Promise<void> {
  const pending = outcome.pending
  if (pending === null) {
    return
  }
  const detail = { direct: true, scope: pending.scope }
  if (!outcome.ok) {
    await auditMcp(
      'mcp.signin_failed',
      pending.server,
      `Sign-in to ${pending.server} failed: ${outcome.message}`,
      detail,
    )
    return
  }
  await auditMcp('mcp.signin_completed', pending.server, `Signed in to MCP server ${pending.server}`, detail)
  noteSignedIn()
  capabilityCache.refresh(pending.plan.cwd).catch((e: unknown) => {
    process.stderr.write(`capability probe after MCP sign-in failed: ${errorText(e)}\n`)
  })
}

const queryValue = (c: Context, name: string) => c.req.query(name)?.slice(0, 4096)

const HOP = 'hop'

/**
 * A loopback sign-in callback without a credential: the Strict local cookie stays behind on the
 * provider's cross-site redirect. One page of Seti's own, with no script, moves the browser
 * to the same address, a same-site navigation that carries it. Null for anything else.
 */
export function loopbackHop(c: Context): Response | null {
  const url = new URL(c.req.url)
  if (c.req.method !== 'GET' || !SIGN_IN_CALLBACK_PATHS.has(url.pathname) || url.searchParams.has(HOP)) {
    return null
  }
  if (currentPublicHost() !== null || !url.searchParams.has('state')) {
    return null
  }
  if (!perClient.take(clientKey(c, false))) {
    return callbackResponse(
      c,
      429,
      refusal('Too many sign-in attempts from here. Wait a few minutes, then start again.'),
    )
  }
  url.searchParams.set(HOP, '1')
  const next = `${url.pathname}${url.search}`
  c.header('Content-Security-Policy', CALLBACK_PAGE_CSP)
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Cache-Control', 'no-store')
  return c.html(hopPage(next))
}

/**
 * GET /api/mcp/auth/callback: the provider sends the user's browser here with `code` and `state`.
 * The code is spent at once; a success goes straight back to the Seti page the sign-in started
 * from, and a failure moves to a clean address that says why.
 */
export async function mcpCallback(c: Context): Promise<Response> {
  if (!perClient.take(clientKey(c, currentPublicHost() !== null))) {
    return callbackResponse(
      c,
      429,
      refusal('Too many sign-in attempts from here. Wait a few minutes, then start again.'),
    )
  }
  const owner = browserOwner()
  if (owner === null || fromDelegate()) {
    return callbackResponse(
      c,
      403,
      refusal('Only you finish a sign-in, in the browser where you are signed in to Seti.'),
    )
  }
  const resultId = c.req.query('result')
  if (resultId !== undefined) {
    return failureShown(
      c,
      resultId,
      owner,
      'This sign-in result has expired. Check the server in Settings, MCP servers.',
    )
  }
  const query = { state: queryValue(c, 'state'), code: queryValue(c, 'code'), error: queryValue(c, 'error') }

  const outcome = await directSignIn.finish(query, owner)
  await record(outcome)
  const server = outcome.pending?.server ?? null
  return finishedResponse(c, MCP_CALLBACK_PATH, {
    owner,
    ok: outcome.ok,
    title: outcome.ok && server !== null ? `Signed in to ${server}` : SIGN_IN_FAILED,
    message: outcome.ok ? null : outcome.message,
    returnTo: outcome.pending?.returnTo ?? '/',
  })
}

/**
 * POST /api/mcp/auth/result/:id: how a sign-in that came back into Seti ended, for the notice the
 * page shows. Only the browser that finished it reads it, once, within two minutes.
 */
export function signInResult(c: Context, id: string): Response {
  const owner = browserOwner()
  const done = owner === null || fromDelegate() ? null : takeSignInDone(id, owner)
  if (done === null) {
    throw new HttpError(404, 'This sign-in result is not one Seti holds for this browser')
  }
  const view: SignInDone = { title: done.title, message: done.message }
  return ok(c, view)
}
