import { modOauthClientInput, modOauthParams, modOauthSignInInput } from '@seti/shared'
import { Hono, type Context } from 'hono'
import { currentPublicHost, servedOrigin } from '../access.js'
import { PUBLIC_ACCESS } from '../config.js'
import { fromDelegate, userOnly } from '../ea-guard.js'
import { HttpError, ok, valid, validJson } from '../http.js'
import { MOD_OAUTH_CALLBACK_PATH, startOrigin } from '../mcp-callback-address.js'
import { callbackResponse } from '../mcp-direct-callback.js'
import type { CallbackPage } from '../mcp-direct-page.js'
import { createSignInResults } from '../mcp-direct-state.js'
import { browserOwner } from '../mcp-direct.js'
import {
  declaredProvider,
  finishOauth,
  oauthStatus,
  setOauthClient,
  signOutOauth,
  startOauth,
  type OauthOutcome,
} from '../mods/oauth-flow.js'
import { auditOauth } from '../mods/oauth-held.js'
import { clientKey, rateLimiter } from '../rate-limit.js'

const perClient = rateLimiter(30, 10 * 60_000)
const results = createSignInResults()

const FAILED = 'Sign-in not finished'
const guard = userOnly('sign a mod in to a service or change that sign-in')

const refusal = (message: string): CallbackPage => ({ title: FAILED, message, returnTo: '/', ok: false })

/** Seti's callback on the address the page is on: its public host, or its own loopback origin. */
function redirectUriOf(c: Context): string | null {
  const origin = startOrigin(c.req.header('origin') ?? servedOrigin(c) ?? undefined, currentPublicHost(), PUBLIC_ACCESS)
  return origin === null ? null : `${origin}${MOD_OAUTH_CALLBACK_PATH}`
}

async function record(outcome: OauthOutcome): Promise<void> {
  const plan = outcome.pending?.plan
  if (plan === undefined) {
    return
  }
  let label = plan.provider
  try {
    label = declaredProvider(plan).label
  } catch {
    label = plan.provider
  }
  if (outcome.ok) {
    await auditOauth('mod.oauth_signin_completed', plan, `Signed the ${plan.mod} mod in to ${label}`)
  } else {
    await auditOauth(
      'mod.oauth_signin_failed',
      plan,
      `Signing the ${plan.mod} mod in to ${label} failed: ${outcome.message}`,
    )
  }
}

const queryValue = (c: Context, name: string) => c.req.query(name)?.slice(0, 4096)

/**
 * GET /api/mod-oauth/callback: the provider sends the user's browser here with `code` and
 * `state`. Only the browser that started the sign-in finishes it, once; the code is spent at
 * once and the browser moves to a clean address that shows how it ended.
 */
async function modOauthCallback(c: Context): Promise<Response> {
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
      return callbackResponse(c, 404, refusal('This sign-in result has expired. Check the mod in Settings.'))
    }
    const title = shown.ok ? 'Signed in' : FAILED
    return callbackResponse(c, 200, { title, message: shown.message, returnTo: shown.returnTo, ok: shown.ok })
  }
  const query = { state: queryValue(c, 'state'), code: queryValue(c, 'code'), error: queryValue(c, 'error') }
  const outcome = await finishOauth(query, owner)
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
  return c.redirect(`${MOD_OAUTH_CALLBACK_PATH}?result=${id}`, 303)
}

/** A mod's sign-ins (oauth.read): the user's alone, refused to the EA, agents, mods and devices. */
export const modOauthRoutes = new Hono()
  .get('/callback', modOauthCallback)
  .get('/:mod/:provider', guard, valid('param', modOauthParams), async (c) =>
    ok(c, await oauthStatus(c.req.valid('param'), redirectUriOf(c))),
  )
  .put('/:mod/:provider/client', guard, valid('param', modOauthParams), validJson(modOauthClientInput), async (c) =>
    ok(c, await setOauthClient(c.req.valid('param'), c.req.valid('json').client_id, redirectUriOf(c))),
  )
  .post('/:mod/:provider/sign-in', guard, valid('param', modOauthParams), validJson(modOauthSignInInput), async (c) => {
    const owner = browserOwner()
    if (owner === null) {
      throw new HttpError(403, 'Only you start a sign-in, in a browser signed in to Seti')
    }
    const { mod, provider } = c.req.valid('param')
    const returnTo = c.req.valid('json').return_to ?? '/'
    return ok(c, await startOauth({ mod, provider, owner, returnTo, redirectUri: redirectUriOf(c) }))
  })
  .delete('/:mod/:provider/sign-in', guard, valid('param', modOauthParams), async (c) =>
    ok(c, await signOutOauth(c.req.valid('param'), redirectUriOf(c))),
  )
