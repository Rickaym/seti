import { oauthProviderWords, type ModOauthProvider, type ModOauthSignInStart, type ModOauthStatus } from '@seti/shared'
import { MCP_SIGN_IN_TTL_MS } from '../config.js'
import { refuseDelegates } from '../ea-guard.js'
import { HttpError } from '../http.js'
import { pkce } from '../mcp-direct-oauth.js'
import { createSignInStates, type PendingSignIn } from '../mcp-direct-state.js'
import { modHost } from './bundled.js'
import { auditOauth, freshRun, sameGrant } from './oauth-held.js'
import { oauthDeadline } from './oauth-http.js'
import { revokeTokens } from './oauth-revoke.js'
import { oauthStore, type OauthKey } from './oauth-store.js'
import { exchangeCode, TokenRefused } from './oauth-tokens.js'

/** What the callback needs to finish a sign-in; the browser never sees any of it. */
interface OauthPlan extends OauthKey {
  clientId: string
  verifier: string
  redirectUri: string
}

const states = createSignInStates<OauthPlan>(MCP_SIGN_IN_TTL_MS)

const SIGN_IN = 'sign a mod in to a service or change that sign-in'

/** The provider a bundled mod's oauth.read grant declares; 404 for any other mod or provider. */
export function declaredProvider(key: OauthKey): ModOauthProvider {
  const mod = modHost.get(key.mod)
  const grant =
    mod?.tier === 'bundled' ? mod.manifest?.capabilities.find((one) => one.name === 'oauth.read') : undefined
  const provider = grant?.name === 'oauth.read' ? grant.providers.find((one) => one.id === key.provider) : undefined
  if (provider === undefined) {
    throw new HttpError(404, `The ${key.mod} mod declares no sign-in to ${key.provider}`)
  }
  return provider
}

/** The declared provider of a running mod, so a sign-in starts only for a mod the user turned on. */
function runningProvider(key: OauthKey): ModOauthProvider {
  const provider = declaredProvider(key)
  if ((modHost.get(key.mod)?.disposers ?? null) === null) {
    throw new HttpError(409, `Turn the ${key.mod} mod on before signing in to ${provider.label}`)
  }
  return provider
}

/** Whether the user entered a client ID and holds a sign-in; never either value. */
export async function oauthStatus(key: OauthKey, redirectUri: string | null): Promise<ModOauthStatus> {
  refuseDelegates(SIGN_IN)
  const provider = declaredProvider(key)
  const held = await oauthStore.tokens(key)
  const usable = held !== null && sameGrant(held, provider)
  return {
    mod: key.mod,
    provider: key.provider,
    label: provider.label,
    client_id_set: await oauthStore.hasClientId(key),
    connected: usable,
    grant_changed: held !== null && !usable,
    asks: oauthProviderWords(provider),
    redirect_uri: redirectUri,
  }
}

/** Sets or clears the client ID; a new one ends the old sign-in, whose tokens it cannot renew. */
export async function setOauthClient(key: OauthKey, clientId: string | null, redirectUri: string | null) {
  refuseDelegates(SIGN_IN)
  const provider = declaredProvider(key)
  if (await oauthStore.setClientId(key, clientId)) {
    freshRun(key)
    const signedOut = await oauthStore.removeTokens(key)
    const what = clientId === null ? 'Cleared' : 'Changed'
    const out = signedOut ? ' and signed it out' : ''
    await auditOauth(
      'mod.oauth_client_changed',
      key,
      `${what} the ${provider.label} client ID of the ${key.mod} mod${out}`,
    )
  }
  return oauthStatus(key, redirectUri)
}

/** How a revocation went, as the audit says it; nothing without a revocation endpoint. */
function revokedWords(revoked: boolean | null, label: string): string {
  if (revoked === null) {
    return ''
  }
  return revoked ? ` and revoked it at ${label}` : `; ${label} did not confirm revoking it`
}

/**
 * Revokes the held tokens at the provider where it offers revocation, then removes them; Seti
 * keeps the client ID so the user can sign in again.
 */
export async function signOutOauth(key: OauthKey, redirectUri: string | null): Promise<ModOauthStatus> {
  refuseDelegates(SIGN_IN)
  const provider = declaredProvider(key)
  const held = await oauthStore.tokens(key)
  const clientId = await oauthStore.clientId(key)
  const revoked = held === null || clientId === null ? null : await revokeTokens(provider, clientId, held)
  if (await oauthStore.removeTokens(key)) {
    const summary = `Signed the ${key.mod} mod out of ${provider.label}${revokedWords(revoked, provider.label)}`
    await auditOauth('mod.oauth_signin_removed', key, summary)
  }
  return oauthStatus(key, redirectUri)
}

/** Where a sign-in starts and returns to. */
export interface OauthStart extends OauthKey {
  owner: string
  returnTo: string
  redirectUri: string | null
}

/** Authorization Code with PKCE on the user's own client ID: no client secret exists to keep. */
export async function startOauth(start: OauthStart): Promise<ModOauthSignInStart> {
  refuseDelegates(SIGN_IN)
  const provider = runningProvider(start)
  const key = { mod: start.mod, provider: start.provider }
  if (start.redirectUri === null) {
    throw new HttpError(
      409,
      'Seti cannot tell which of its own addresses this page is on, so it cannot come back to it',
    )
  }
  const clientId = await oauthStore.clientId(key)
  if (clientId === null) {
    throw new HttpError(409, `Enter the client ID of your ${provider.label} app first`)
  }
  const { verifier, challenge } = pkce()
  const plan: OauthPlan = { ...key, clientId, verifier, redirectUri: start.redirectUri }
  const pending: PendingSignIn<OauthPlan> = {
    owner: start.owner,
    server: `${key.mod}:${key.provider}`,
    scope: key.mod,
    returnTo: start.returnTo,
    plan,
  }
  const url = new URL(provider.authorize)
  const params: [string, string][] = [
    ['response_type', 'code'],
    ['client_id', clientId],
    ['scope', provider.scopes.join(' ')],
    ['redirect_uri', start.redirectUri],
    ['state', states.issue(pending)],
    ['code_challenge_method', 'S256'],
    ['code_challenge', challenge],
  ]
  params.forEach(([name, value]) => {
    url.searchParams.set(name, value)
  })
  await auditOauth('mod.oauth_signin_started', key, `Started signing the ${key.mod} mod in to ${provider.label}`)
  return { authorization_url: url.href }
}

/** How a callback ended; `pending` is set once a state Seti issued matched. */
export interface OauthOutcome {
  ok: boolean
  message: string
  pending: PendingSignIn<OauthPlan> | null
}

const REFUSED: Record<'unknown' | 'expired' | 'other_session', string> = {
  unknown: 'This sign-in link is not one Seti is waiting for, or it was already used. Start the sign-in again.',
  expired: 'This sign-in took too long and expired. Start it again.',
  other_session: 'This sign-in was started in another Seti session. Start it again here.',
}

export interface OauthCallbackQuery {
  state: string | undefined
  code: string | undefined
  error: string | undefined
}

const ERROR_CODE = /^[\w.-]{1,60}$/

/** Trades the code and stores the tokens; a mismatch at any step changes nothing. */
async function trade(pending: PendingSignIn<OauthPlan>, code: string): Promise<OauthOutcome> {
  const { plan } = pending
  const provider = runningProvider(plan)
  if ((await oauthStore.clientId(plan)) !== plan.clientId) {
    return { ok: false, message: 'The client ID changed during the sign-in. Start it again.', pending }
  }
  const tokens = await exchangeCode(provider, { ...plan, code }, oauthDeadline())
  await oauthStore.putTokens(plan, tokens)
  freshRun(plan)
  return { ok: true, message: `The ${plan.mod} mod is signed in to ${provider.label}.`, pending }
}

/** Matches the state to the browser that started it, once, then finishes the sign-in. */
export async function finishOauth(query: OauthCallbackQuery, owner: string): Promise<OauthOutcome> {
  const taken = query.state === undefined ? null : states.take(query.state, owner)
  if (taken === null) {
    return { ok: false, message: REFUSED.unknown, pending: null }
  }
  if (!taken.ok) {
    return { ok: false, message: REFUSED[taken.reason], pending: null }
  }
  const { pending } = taken
  if (query.code === undefined) {
    const error = query.error !== undefined && ERROR_CODE.test(query.error) ? ` (${query.error})` : ''
    return { ok: false, message: `The sign-in was not approved${error}.`, pending }
  }
  try {
    return await trade(pending, query.code)
  } catch (e) {
    const reason = e instanceof HttpError || e instanceof TokenRefused ? e.message : 'The sign-in failed'
    return { ok: false, message: `${reason}. Start the sign-in again.`, pending }
  }
}

/**
 * Removes the client IDs and tokens Seti holds for a provider no hosted mod declares any more,
 * such as after a release drops it, since no route could reach them to sign out.
 */
export async function sweepOauthSignIns(): Promise<void> {
  for (const key of await oauthStore.held()) {
    let declared = true
    try {
      declaredProvider(key)
    } catch {
      declared = false
    }
    if (!declared && (await oauthStore.removeAll(key))) {
      const summary = `Removed the ${key.provider} sign-in Seti held for the ${key.mod} mod, which no longer declares it`
      await auditOauth('mod.oauth_signin_removed', key, summary, 'system')
    }
  }
}
