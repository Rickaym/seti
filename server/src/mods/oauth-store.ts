import { createHash } from 'node:crypto'
import { isRecord, type ModOauthProvider, type ModOauthSecretName } from '@seti/shared'
import { sealedSecrets, secret, secretStamp } from '../secrets.js'
import { secretRows } from '../store/secrets.js'

/** What a finished sign-in holds; it never leaves the server. */
export interface HeldTokens {
  access: string
  refresh: string | null
  /** When the access token expires, as epoch ms; null when the provider did not say. */
  expiresAt: number | null
  /** The fingerprint of the declaration the user signed in under; see `grantFingerprint`. */
  grant: string
}

/**
 * A provider declaration's fingerprint: its endpoints, scopes, API host and paths. A sign-in made
 * under one fingerprint is never used under another, so a changed grant needs the user again. The
 * image host is left out, since no token ever goes there.
 */
export const grantFingerprint = ({ authorize, token, scopes, api, paths }: ModOauthProvider) =>
  createHash('sha256').update(JSON.stringify({ authorize, token, scopes, api, paths })).digest('hex')

/** A mod's provider, as Seti keeps its sign-in. */
export interface OauthKey {
  mod: string
  provider: string
}

const clientName = ({ mod, provider }: OauthKey): ModOauthSecretName => `mod_oauth_client:${mod}:${provider}`
const tokensName = ({ mod, provider }: OauthKey): ModOauthSecretName => `mod_oauth_tokens:${mod}:${provider}`

const encode = ({ access, refresh, expiresAt, grant }: HeldTokens) =>
  JSON.stringify({ access, refresh, expiresAt, grant })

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
    grant: typeof parsed.grant === 'string' ? parsed.grant : '',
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
  /** Every mod and provider Seti holds a client ID or tokens for. */
  held: async (): Promise<OauthKey[]> => {
    const rows = await secretRows.withPrefix('mod_oauth_')
    const keys = rows.flatMap(({ name }) => {
      const [, mod, provider] = name.split(':')
      return mod === undefined || provider === undefined ? [] : [`${mod}:${provider}`]
    })
    return [...new Set(keys)].map((id) => {
      const [mod = '', provider = ''] = id.split(':')
      return { mod, provider }
    })
  },
  /** Forgets the client ID and the tokens of a sign-in. */
  removeAll: async (key: OauthKey): Promise<boolean> => {
    const tokens = await sealedSecrets.remove(tokensName(key))
    const client = await sealedSecrets.remove(clientName(key))
    return tokens || client
  },
}
