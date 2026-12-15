import type { ModOauthProvider } from '@seti/shared'
import { oauthDeadline, sendOauth } from './oauth-http.js'
import type { HeldTokens } from './oauth-store.js'

/**
 * Asks the provider to revoke the sign-in (RFC 7009) where it declares a revocation endpoint:
 * true once it answers 200, false on any other answer or failure, null with no endpoint.
 */
export async function revokeTokens(provider: ModOauthProvider, clientId: string, held: HeldTokens) {
  if (provider.revoke === undefined) {
    return null
  }
  const token = held.refresh ?? held.access
  const hint = held.refresh === null ? 'access_token' : 'refresh_token'
  const form = new URLSearchParams({ token, token_type_hint: hint, client_id: clientId })
  try {
    const answer = await sendOauth(
      { url: new URL(provider.revoke), method: 'POST', form, secrets: [token, clientId], label: provider.label },
      oauthDeadline(),
    )
    return answer.status === 200
  } catch {
    return false
  }
}
