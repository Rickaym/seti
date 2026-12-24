import { createHash } from 'node:crypto'
import { isRecord } from '@seti/shared'
import type { Fetch } from '../mcp-oauth.js'
import { ask, bearer, jsonOf } from './http.js'

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'
const MAX_ANSWER = 1024 * 1024
const MAX_ALIASES = 200
/** How long the user's addresses and signature answer again without asking Google. */
const CACHE_MS = 10 * 60_000

/** Whether the reply carries the user's Gmail signature, and why not when it does not. */
export type SignatureState = 'added' | 'not_asked' | 'none_set' | 'unreadable'

/** Who the user is at Gmail, as far as a reply needs it. */
export interface Identity {
  /** Every address of the user, lower case: the default alias and every send-as alias. */
  addresses: string[]
  /** The default alias's address and display name, for From; null when Seti read no alias. */
  from: { address: string; name: string } | null
  /** The default alias's signature HTML; null when it has none or Seti could not read it. */
  signature: string | null
  /** Whether Seti could read the send-as settings at all. */
  settingsRead: boolean
}

const str = (value: unknown) => (typeof value === 'string' ? value : '')

async function readGmail(token: string, path: string, fetcher: Fetch) {
  try {
    const res = await ask(fetcher, `${API}${path}`, { headers: bearer(token) })
    if (!res.ok) {
      await res.body?.cancel()
      return null
    }
    return await jsonOf(res, MAX_ANSWER)
  } catch {
    return null
  }
}

/** The user's send-as aliases; null when the settings could not be read. */
async function sendAs(token: string, fetcher: Fetch): Promise<Identity | null> {
  const answer = await readGmail(token, '/settings/sendAs', fetcher)
  const aliases = (Array.isArray(answer?.sendAs) ? (answer.sendAs as unknown[]) : [])
    .filter(isRecord)
    .slice(0, MAX_ALIASES)
  const addresses = aliases.map((alias) => str(alias.sendAsEmail).toLowerCase()).filter((one) => one.includes('@'))
  if (answer === null || addresses.length === 0) {
    return null
  }
  const main = aliases.find((alias) => alias.isDefault === true) ?? aliases.find((alias) => alias.isPrimary === true)
  const address = str(main?.sendAsEmail)
  const signature = str(main?.signature).trim()
  return {
    addresses,
    from: address.includes('@') ? { address, name: str(main?.displayName) } : null,
    signature: signature === '' ? null : signature,
    settingsRead: true,
  }
}

/** The account's own address from the profile, when the settings cannot be read. */
async function profile(token: string, fetcher: Fetch): Promise<Identity> {
  const answer = await readGmail(token, '/profile', fetcher)
  const address = str(answer?.emailAddress).toLowerCase()
  return { addresses: address.includes('@') ? [address] : [], from: null, signature: null, settingsRead: false }
}

const cache = new Map<string, { at: number; identity: Identity }>()

/**
 * The user's addresses, From and signature for an account: the send-as settings when the
 * sign-in's scopes cover them (the readiness check's `settings`), else the profile's address
 * alone. Kept in memory for CACHE_MS per account and token fingerprint, a hash that never holds
 * the token; nothing of it is stored or logged.
 */
export async function identityOf(
  account: string,
  token: string,
  canReadSettings: boolean,
  fetcher: Fetch,
): Promise<Identity> {
  const fingerprint = createHash('sha256').update(token).digest('hex').slice(0, 16)
  const key = `${account}|${fingerprint}|${String(canReadSettings)}`
  const kept = cache.get(key)
  if (kept !== undefined && Date.now() - kept.at < CACHE_MS) {
    return kept.identity
  }
  const identity = (canReadSettings ? await sendAs(token, fetcher) : null) ?? (await profile(token, fetcher))
  if (identity.addresses.length > 0) {
    cache.set(key, { at: Date.now(), identity })
  }
  return identity
}

/** Forgets every cached identity, as tests and a new sign-in need. */
export function forgetIdentities(): void {
  cache.clear()
}
