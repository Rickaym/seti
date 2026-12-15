import type { UiModApi } from '@seti/mod-api'
import type { ModManifest, ModOauthSignInStart, ModOauthStatus } from '@seti/shared'
import { apiGet, apiPost, apiPut, apiRequest } from '@/api'

/** The user's controls for a mod's held sign-ins, refused unless its manifest asks for oauth.read. */
export function signInsOf(manifest: ModManifest): UiModApi['signIns'] {
  const base = (provider: string) => {
    if (!manifest.capabilities.some((capability) => capability.name === 'oauth.read')) {
      throw new Error(`${manifest.name} does not hold oauth.read`)
    }
    return `/mod-oauth/${encodeURIComponent(manifest.id)}/${encodeURIComponent(provider)}`
  }
  return {
    status: async (provider) => apiGet<ModOauthStatus>(base(provider)),
    setClientId: async (provider, clientId) =>
      apiPut<ModOauthStatus>(`${base(provider)}/client`, { client_id: clientId }),
    connect: async (provider) => {
      const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`
      const start = await apiPost<ModOauthSignInStart>(`${base(provider)}/sign-in`, { return_to: returnTo })
      window.location.assign(start.authorization_url)
    },
    disconnect: async (provider) => apiRequest<ModOauthStatus>('DELETE', `${base(provider)}/sign-in`),
  }
}
