import type { AuditKind, ModOauthProvider } from '@seti/shared'
import { audit } from '../audit.js'
import { HttpError } from '../http.js'
import { grantFingerprint, oauthStore, type HeldTokens, type OauthKey } from './oauth-store.js'
import { refreshTokens, signInAgain, TokenRefused } from './oauth-tokens.js'

/** How long before its expiry an access token is renewed. */
const RENEW_MARGIN_MS = 60_000

/** Records a change to a mod's sign-in by its kind and provider, never a value. */
export async function auditOauth(kind: AuditKind, key: OauthKey, summary: string, actor: 'user' | 'system' = 'user') {
  await audit.record({
    actor,
    kind,
    subject_type: 'mod',
    subject_id: key.mod,
    summary,
    detail: { mod: key.mod, provider: key.provider },
  })
}

const renewing = new Map<string, Promise<HeldTokens>>()

/** Sign-ins whose last renewal failed and was audited, so a run of failures is recorded once. */
const failing = new Set<string>()

/** Sign-ins whose grant changed since the user signed in, audited once each. */
const outgrown = new Set<string>()

const idOf = ({ mod, provider }: OauthKey) => `${mod}:${provider}`

/** Starts a new run for audits of a sign-in, as a new sign-in or client ID does. */
export function freshRun(key: OauthKey): void {
  failing.delete(idOf(key))
  outgrown.delete(idOf(key))
}

/** The 409 a read gets when the mod's grant changed after the user signed in. */
const grantChanged = (key: OauthKey, provider: ModOauthProvider) =>
  new HttpError(409, `The ${key.mod} mod now asks for different ${provider.label} access; connect it again to allow it`)

/** Whether held tokens were given under the provider as the mod declares it now. */
export const sameGrant = (held: HeldTokens, provider: ModOauthProvider) => held.grant === grantFingerprint(provider)

async function refuseOutgrown(key: OauthKey, provider: ModOauthProvider): Promise<never> {
  if (!outgrown.has(idOf(key))) {
    outgrown.add(idOf(key))
    const summary = `Stopped using the ${provider.label} sign-in of the ${key.mod} mod: the mod's grant changed`
    await auditOauth('mod.oauth_grant_changed', key, summary, 'system')
  }
  throw grantChanged(key, provider)
}

/** Records a failed renewal by the provider's error code alone; a lapsed sign-in every time. */
async function auditRefreshFailed(key: OauthKey, provider: ModOauthProvider, e: TokenRefused | HttpError) {
  const id = `${key.mod}:${key.provider}`
  const removed = e instanceof TokenRefused && e.final && (await oauthStore.removeTokens(key))
  if (!removed && failing.has(id)) {
    return
  }
  failing.add(id)
  const what = `Seti could not renew the ${provider.label} sign-in of the ${key.mod} mod: ${e.message}`
  await auditOauth('mod.oauth_refresh_failed', key, removed ? `${what}; it signed the mod out` : what, 'system')
}

/** Renews the tokens once; a provider that refuses the grant itself ends the held sign-in. */
async function renew(key: OauthKey, provider: ModOauthProvider, held: HeldTokens, signal: AbortSignal) {
  const clientId = await oauthStore.clientId(key)
  if (clientId === null) {
    throw signInAgain(provider)
  }
  let next: HeldTokens
  try {
    next = await refreshTokens(provider, clientId, held, signal)
  } catch (e) {
    if (!(e instanceof TokenRefused || e instanceof HttpError)) {
      throw e
    }
    await auditRefreshFailed(key, provider, e)
    if (e instanceof TokenRefused && e.final) {
      throw signInAgain(provider)
    }
    throw e instanceof TokenRefused ? new HttpError(502, e.message) : e
  }
  failing.delete(`${key.mod}:${key.provider}`)
  if (await oauthStore.replaceTokens(key, held, next)) {
    return next
  }
  const current = await oauthStore.tokens(key)
  if (current === null) {
    throw signInAgain(provider)
  }
  return current
}

/**
 * The tokens a read uses: renewed when they are about to expire, or when the API refused the
 * access token `refused`. Reads at the same moment share one renewal.
 */
export async function freshTokens(
  key: OauthKey,
  provider: ModOauthProvider,
  refused: string | null,
  signal: AbortSignal,
): Promise<HeldTokens> {
  const held = await oauthStore.tokens(key)
  if (held === null) {
    throw new HttpError(409, `You have not signed in to ${provider.label} for the ${key.mod} mod`)
  }
  if (!sameGrant(held, provider)) {
    return refuseOutgrown(key, provider)
  }
  const expiring = held.expiresAt !== null && held.expiresAt - RENEW_MARGIN_MS <= Date.now()
  if (refused === null ? !expiring : held.access !== refused) {
    return held
  }
  const id = `${key.mod}:${key.provider}`
  const running = renewing.get(id)
  if (running !== undefined) {
    return running
  }
  const renewal = renew(key, provider, held, signal).finally(() => {
    renewing.delete(id)
  })
  renewing.set(id, renewal)
  return renewal
}
