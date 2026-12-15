import { isRecord, type ModOauthSecretName } from '@seti/shared'
import { sealedSecrets, secret, secretStamp } from '../secrets.js'

/** What a finished sign-in holds; it never leaves the server. */
export interface HeldTokens {
  access: string
  refresh: string | null
  /** When the access token expires, as epoch ms; null when the provider did not say. */
  expiresAt: number | null
}

/** A mod's provider, as Seti keeps its sign-in. */
export interface OauthKey {
  mod: string
  provider: string
}

const clientName = ({ mod, provider }: OauthKey): ModOauthSecretName => `mod_oauth_client:${mod}:${provider}`
const tokensName = ({ mod, provider }: OauthKey): ModOauthSecretName => `mod_oauth_tokens:${mod}:${provider}`

const encode = ({ access, refresh, expiresAt }: HeldTokens) => JSON.stringify({ access, refresh, expiresAt })

function decode(text: string | null): HeldTokens | null {
  let parsed: unknown = null
  try {
    parsed = text === null ? null : JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.access !== 'string' || parsed.access === '') {
    return null
  }
  return {
    access: parsed.access,
    refresh: typeof parsed.refresh === 'string' && parsed.refresh !== '' ? parsed.refresh : null,
    expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : null,
  }
}

/**
 * The client ID and tokens of each mod's sign-in, sealed in Seti's secret store beside its other
 * held sign-ins, never in mod storage. Callers never send these values to a client or a log.
 */
export const oauthStore = {
  clientId: async (key: OauthKey): Promise<string | null> => secret(clientName(key)),
  hasClientId: async (key: OauthKey): Promise<boolean> => (await secretStamp(clientName(key))) !== null,
  /** Sets or clears the client ID; false when it already held that value. */
  setClientId: async (key: OauthKey, value: string | null): Promise<boolean> => {
    if ((await secret(clientName(key))) === value) {
      return false
    }
    if (value === null) {
      return sealedSecrets.remove(clientName(key))
    }
    await sealedSecrets.put(clientName(key), value)
    return true
  },
  tokens: async (key: OauthKey): Promise<HeldTokens | null> => decode(await secret(tokensName(key))),
  connected: async (key: OauthKey): Promise<boolean> => (await secretStamp(tokensName(key))) !== null,
  putTokens: async (key: OauthKey, tokens: HeldTokens): Promise<void> => {
    await sealedSecrets.put(tokensName(key), encode(tokens))
  },
  /** Stores renewed tokens only while the old ones are still in place; false when they changed. */
  replaceTokens: async (key: OauthKey, old: HeldTokens, next: HeldTokens): Promise<boolean> =>
    sealedSecrets.replaceIf(tokensName(key), encode(old), encode(next)),
  removeTokens: async (key: OauthKey): Promise<boolean> => sealedSecrets.remove(tokensName(key)),
}
