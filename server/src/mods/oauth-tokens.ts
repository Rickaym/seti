import { isRecord, type ModOauthProvider } from '@seti/shared'
import { HttpError } from '../http.js'
import { sendOauth } from './oauth-http.js'
import { grantFingerprint, type HeldTokens } from './oauth-store.js'

const ERROR_CODE = /^[\w.-]{1,60}$/

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)

/** A token endpoint's refusal: its OAuth error code or HTTP status, never text it echoed. */
export class TokenRefused extends Error {
  /** True for invalid_grant: the grant is revoked, expired or replaced, so the sign-in is over. */
  readonly final: boolean

  constructor(message: string, final: boolean) {
    super(message)
    this.final = final
  }
}

function parsed(body: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(body)
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

/** One POST to the provider's token endpoint, with the form's values kept out of any error. */
async function tokenCall(provider: ModOauthProvider, form: URLSearchParams, signal: AbortSignal): Promise<HeldTokens> {
  const now = Date.now()
  const secrets = [...form.entries()].filter(([name]) => name !== 'grant_type').map(([, value]) => value)
  const response = await sendOauth(
    {
      url: new URL(provider.token),
      method: 'POST',
      form,
      secrets,
      label: provider.label,
      keepAnswer: true,
    },
    signal,
  )
  const json = parsed(response.body)
  const access = text(json.access_token)
  if (response.status !== 200 || access === null) {
    const error = text(json.error)
    const code = error !== null && ERROR_CODE.test(error) ? error : `HTTP ${String(response.status)}`
    throw new TokenRefused(`${provider.label} refused the sign-in (${code})`, error === 'invalid_grant')
  }
  const expiresIn = typeof json.expires_in === 'number' && json.expires_in > 0 ? json.expires_in : null
  return {
    access,
    refresh: text(json.refresh_token),
    grant: grantFingerprint(provider),
    expiresAt: expiresIn === null ? null : now + expiresIn * 1000,
  }
}

/** What a callback trades for tokens: the code, the PKCE verifier and the same redirect URI. */
export interface CodeExchange {
  clientId: string
  code: string
  verifier: string
  redirectUri: string
}

/** Trades the authorization code for tokens, proving the sign-in with the PKCE verifier. */
export async function exchangeCode(provider: ModOauthProvider, exchange: CodeExchange, signal: AbortSignal) {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: exchange.code,
    redirect_uri: exchange.redirectUri,
    client_id: exchange.clientId,
    code_verifier: exchange.verifier,
  })
  return tokenCall(provider, form, signal)
}

/** Renews the access token; a provider that sends no new refresh token keeps the old one. */
export async function refreshTokens(
  provider: ModOauthProvider,
  clientId: string,
  held: HeldTokens,
  signal: AbortSignal,
) {
  if (held.refresh === null) {
    throw new TokenRefused(`${provider.label} gave no way to renew the sign-in`, true)
  }
  const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: held.refresh, client_id: clientId })
  const renewed = await tokenCall(provider, form, signal)
  return { ...renewed, refresh: renewed.refresh ?? held.refresh }
}

/** The 409 a read gets when the user must sign in again. */
export const signInAgain = (provider: ModOauthProvider) =>
  new HttpError(409, `Your sign-in to ${provider.label} has lapsed; sign in again`)
