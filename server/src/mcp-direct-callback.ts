import type { Context } from 'hono'
import { currentPublicHost } from './access.js'
import { capabilityCache } from './capabilities.js'
import { fromDelegate } from './ea-guard.js'
import { errorText } from './error-text.js'
import { auditMcp } from './mcp-actions.js'
import { MCP_CALLBACK_PATH, SIGN_IN_CALLBACK_PATHS } from './mcp-callback-address.js'
import { CALLBACK_PAGE_CSP, callbackPage, type CallbackPage, hopPage } from './mcp-direct-page.js'
import { createSignInResults } from './mcp-direct-state.js'
import { browserOwner, type DirectOutcome, directSignIn } from './mcp-direct.js'
import { noteSignedIn } from './mcp-session-status.js'
import { clientKey, rateLimiter } from './rate-limit.js'

const perClient = rateLimiter(30, 10 * 60_000)
const results = createSignInResults()

const FAILED = 'Sign-in not finished'

/** A sign-in callback's page of Seti's own: no script, no referrer, never cached. */
export function callbackResponse(c: Context, status: 200 | 403 | 404 | 429, page: CallbackPage): Response {
  c.header('Content-Security-Policy', CALLBACK_PAGE_CSP)
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Cache-Control', 'no-store')
  return c.html(callbackPage(page), status)
}

const refusal = (message: string): CallbackPage => ({ title: FAILED, message, returnTo: '/', ok: false })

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
 * The code is spent at once and the browser moves to a clean address that shows the result.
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
    const shown = results.read(resultId, owner)
    if (shown === null) {
      return callbackResponse(
        c,
        404,
        refusal('This sign-in result has expired. Check the server in Settings, MCP servers.'),
      )
    }
    const title = shown.ok && shown.server !== null ? `Signed in to ${shown.server}` : FAILED
    return callbackResponse(c, 200, { title, message: shown.message, returnTo: shown.returnTo, ok: shown.ok })
  }
  const query = { state: queryValue(c, 'state'), code: queryValue(c, 'code'), error: queryValue(c, 'error') }

  const outcome = await directSignIn.finish(query, owner)
  await record(outcome)
  const id = results.put({
    owner,
    ok: outcome.ok,
    server: outcome.pending?.server ?? null,
    message: outcome.message,
    returnTo: outcome.pending?.returnTo ?? '/',
  })
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Cache-Control', 'no-store')
  return c.redirect(`${MCP_CALLBACK_PATH}?result=${id}`, 303)
}
