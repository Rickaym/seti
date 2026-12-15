import type { AuditKind, ModOauthProvider } from '@seti/shared'
import { audit } from '../audit.js'
import { HttpError } from '../http.js'
import { oauthStore, type HeldTokens, type OauthKey } from './oauth-store.js'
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
async function renew(key: OauthKey, provider: ModOauthProvider, held: HeldTokens): Promise<HeldTokens> {
  const clientId = await oauthStore.clientId(key)
  if (clientId === null) {
    throw signInAgain(provider)
  }
  let next: HeldTokens
  try {
    next = await refreshTokens(provider, clientId, held)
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
export async function freshTokens(key: OauthKey, provider: ModOauthProvider, refused: string | null) {
  const held = await oauthStore.tokens(key)
  if (held === null) {
    throw new HttpError(409, `You have not signed in to ${provider.label} for the ${key.mod} mod`)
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
  const renewal = renew(key, provider, held).finally(() => {
    renewing.delete(id)
  })
  renewing.set(id, renewal)
  return renewal
}
