import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isRecord } from '@seti/shared'
import type { Client, Tokens } from './mcp-direct-oauth.js'
import { replaceFile, withStorageLock } from './mcp-oauth.js'

type Json = Record<string, unknown>

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)

/** A remote server's config entry as Claude Code keeps it, without anything Seti need not read. */
export interface RemoteConfig {
  type: string
  url: string
  headers: unknown
  clientId: string | undefined
  scope: string | undefined
}

/** The remote config of an entry with an http or sse URL; null for any other server. */
export function remoteConfig(entry: Json | null): RemoteConfig | null {
  const type = text(entry?.type)
  const url = text(entry?.url)
  if (entry === null || (type !== 'http' && type !== 'sse') || url === undefined || !URL.canParse(url)) {
    return null
  }
  const oauth = isRecord(entry.oauth) ? entry.oauth : {}
  return { type, url, headers: entry.headers, clientId: text(oauth.clientId), scope: text(oauth.scope) }
}

/** The key Claude Code stores a server's sign-in under: its name and a hash of how it connects. */
export function loginKey(name: string, config: RemoteConfig): string {
  const shape = JSON.stringify({ type: config.type, url: config.url, headers: config.headers ?? {} })
  return `${name}|${createHash('sha256').update(shape).digest('hex').slice(0, 16)}`
}

function readJson(file: string): Json | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

const section = (data: Json | null, name: string): Json => {
  const value = data?.[name]
  return isRecord(value) ? value : {}
}

/** The secret of the server's own OAuth client, as `claude mcp add --client-secret` stored it. */
export function ownClientSecret(file: string, key: string): string | undefined {
  const entry = section(readJson(file), 'mcpOAuthClientConfig')[key]
  return isRecord(entry) ? text(entry.clientSecret) : undefined
}

/** The client Seti registered for this redirect URI at an earlier sign-in, to use again. */
export function registeredClient(file: string, key: string, redirectUri: string): Client | undefined {
  const entry = section(readJson(file), 'mcpOAuth')[key]
  if (!isRecord(entry) || entry.redirectUri !== redirectUri) {
    return undefined
  }
  const clientId = text(entry.clientId)
  return clientId === undefined ? undefined : { clientId, clientSecret: text(entry.clientSecret) }
}

/** Everything a finished sign-in stores, in the shape Claude Code reads and refreshes. */
export interface Login {
  key: string
  name: string
  serverUrl: string
  issuer: string
  client: Client
  ownClient: boolean
  redirectUri: string
  tokens: Tokens
}

function entryOf(login: Login, now: number): Json {
  const { tokens, client } = login
  return {
    serverName: login.name,
    serverUrl: login.serverUrl,
    accessToken: tokens.accessToken,
    ...(tokens.refreshToken === undefined ? {} : { refreshToken: tokens.refreshToken }),
    ...(tokens.expiresIn === undefined ? {} : { expiresAt: now + tokens.expiresIn * 1000 }),
    ...(tokens.scope === undefined ? {} : { scope: tokens.scope }),
    clientId: client.clientId,
    ...(login.ownClient || client.clientSecret === undefined ? {} : { clientSecret: client.clientSecret }),
    redirectUri: login.redirectUri,
    discoveryState: { authorizationServerUrl: login.issuer },
  }
}

/** Claude Code skips a server it saw refuse it for a while; its own sign-in clears the mark. */
const NEEDS_AUTH_CACHE = 'mcp-needs-auth-cache.json'

function forgetNeedsAuth(file: string, name: string): void {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  const data = stat?.isFile() === true ? readJson(file) : null
  if (stat === undefined || data === null || !(name in data)) {
    return
  }
  const kept = Object.fromEntries(Object.entries(data).filter(([key]) => key !== name))
  replaceFile(file, JSON.stringify(kept), stat.mode & 0o777)
}

const LOCK_TRIES = 20
const LOCK_WAIT_MS = 50

const pause = async (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Writes the sign-in under Claude Code's store lock, replacing the server's earlier one. */
export async function storeLogin(file: string, login: Login, now: number = Date.now()): Promise<void> {
  for (let tries = 0; tries < LOCK_TRIES; tries += 1) {
    const written = withStorageLock(file, () => {
      const stat = fs.lstatSync(file, { throwIfNoEntry: false })
      if (stat !== undefined && !stat.isFile()) {
        throw new Error('The sign-in store is not a plain file')
      }
      const data = stat === undefined ? {} : readJson(file)
      if (data === null) {
        throw new Error('The sign-in store could not be read')
      }
      const logins = { ...section(data, 'mcpOAuth'), [login.key]: entryOf(login, now) }
      replaceFile(file, JSON.stringify({ ...data, mcpOAuth: logins }), stat === undefined ? 0o600 : stat.mode & 0o777)
      return true
    })
    if (written === true) {
      forgetNeedsAuth(path.join(path.dirname(file), NEEDS_AUTH_CACHE), login.name)
      return
    }
    await pause(LOCK_WAIT_MS)
  }
  throw new Error('The sign-in store stayed locked; try again')
}
