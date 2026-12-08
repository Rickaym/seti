import { createHash, randomBytes } from 'node:crypto'
import { isRecord } from '@seti/shared'
import { withOfflineAccess } from './mcp-auth.js'
import type { Fetch } from './mcp-oauth.js'

const TIMEOUT_MS = 15_000

type Json = Record<string, unknown>

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)

/** A sign-in Seti cannot take back itself; the message says why, for the paste box. */
export class DirectUnavailable extends Error {}

const isLoopback = (url: URL) => url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)

/** An endpoint Seti sends a request to: https, or loopback for a server on this host. */
const allowed = (value: string | undefined): value is string =>
  value !== undefined && URL.canParse(value) && (new URL(value).protocol === 'https:' || isLoopback(new URL(value)))

function trimSlash(value: string): string {
  let end = value.length
  while (end > 0 && value[end - 1] === '/') {
    end -= 1
  }
  return value.slice(0, end)
}

async function getJson(url: string, fetcher: Fetch): Promise<Json | null> {
  try {
    const res = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body: unknown = res.ok ? await res.json() : null
    return isRecord(body) ? body : null
  } catch {
    return null
  }
}

async function firstJson(urls: string[], fetcher: Fetch): Promise<Json | null> {
  for (const url of urls) {
    const body = await getJson(url, fetcher)
    if (body !== null) {
      return body
    }
  }
  return null
}

/** What the server's protected-resource metadata names: its authorization server and resource. */
interface Resource {
  issuer: string
  resource: string
  scopes: string[]
}

async function protectedResource(server: URL, fetcher: Fetch): Promise<Resource> {
  const path = trimSlash(server.pathname)
  const base = `${server.origin}/.well-known/oauth-protected-resource`
  const body = await firstJson(path === '' ? [base] : [`${base}${path}`, base], fetcher)
  const servers = Array.isArray(body?.authorization_servers) ? body.authorization_servers : []
  const issuer = text(servers[0])
  const scopes = Array.isArray(body?.scopes_supported) ? body.scopes_supported.filter((s) => typeof s === 'string') : []
  return {
    issuer: allowed(issuer) ? issuer : server.origin,
    resource: allowed(text(body?.resource)) ? (text(body?.resource) ?? server.href) : server.href,
    scopes,
  }
}

/** The authorization server's endpoints, from its RFC 8414 or OpenID metadata. */
export interface AuthServer {
  issuer: string
  authorizationEndpoint: string
  tokenEndpoint: string
  registrationEndpoint: string | undefined
}

async function authServer(issuer: string, fetcher: Fetch): Promise<AuthServer> {
  const url = new URL(issuer)
  const suffix = trimSlash(url.pathname)
  const body = await firstJson(
    [
      `${url.origin}/.well-known/oauth-authorization-server${suffix}`,
      `${url.origin}/.well-known/openid-configuration${suffix}`,
      `${url.origin}${suffix}/.well-known/openid-configuration`,
    ],
    fetcher,
  )
  const authorizationEndpoint = text(body?.authorization_endpoint)
  const tokenEndpoint = text(body?.token_endpoint)
  if (!allowed(authorizationEndpoint) || !allowed(tokenEndpoint)) {
    throw new DirectUnavailable('Seti found no sign-in endpoints of its own to use.')
  }
  const methods = Array.isArray(body?.code_challenge_methods_supported) ? body.code_challenge_methods_supported : null
  if (methods !== null && !methods.includes('S256')) {
    throw new DirectUnavailable('Its sign-in does not support the PKCE check Seti needs.')
  }
  const registration = text(body?.registration_endpoint)
  return {
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint: allowed(registration) ? registration : undefined,
  }
}

/** Where the server's sign-in happens and what it grants. */
export interface Discovery {
  auth: AuthServer
  resource: string
  scopes: string[]
}

export async function discover(serverUrl: string, fetcher: Fetch): Promise<Discovery> {
  if (!allowed(serverUrl)) {
    throw new DirectUnavailable('Its address is not https, so Seti does not sign in to it itself.')
  }
  const resource = await protectedResource(new URL(serverUrl), fetcher)
  return { auth: await authServer(resource.issuer, fetcher), resource: resource.resource, scopes: resource.scopes }
}

/** The OAuth client a sign-in uses: the server's own, or one registered for Seti's address. */
export interface Client {
  clientId: string
  clientSecret: string | undefined
}

const postHeaders = { accept: 'application/json' }

const ERROR_CODE = /^[\w.-]{1,60}$/

/** The provider's OAuth error code, or the HTTP status; never free text it may have echoed. */
function errorCode(json: Json, res: Response | null): string {
  const error = text(json.error)
  if (error !== undefined && ERROR_CODE.test(error)) {
    return error
  }
  return res === null ? 'no answer' : `HTTP ${String(res.status)}`
}

/** RFC 7591 registration of a client whose one redirect URI is Seti's callback. */
export async function register(auth: AuthServer, name: string, redirectUri: string, fetcher: Fetch): Promise<Client> {
  if (auth.registrationEndpoint === undefined) {
    throw new DirectUnavailable('It needs its own OAuth client and offers no registration for Seti.')
  }
  const res = await fetcher(auth.registrationEndpoint, {
    method: 'POST',
    headers: { ...postHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: `Seti (${name})`,
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null)
  const body: unknown = res === null ? null : await res.json().catch(() => null)
  const json = isRecord(body) ? body : {}
  const clientId = text(json.client_id)
  if (res?.ok !== true || clientId === undefined) {
    const error = errorCode(json, res)
    throw new DirectUnavailable(`It refused to register Seti's address (${error}); it may accept only local ones.`)
  }
  return { clientId, clientSecret: text(json.client_secret) }
}

const base64url = (bytes: Buffer) => bytes.toString('base64url')

/** A fresh PKCE verifier and its S256 challenge. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32))
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) }
}

interface AuthorizationRequest {
  auth: AuthServer
  client: Client
  redirectUri: string
  state: string
  challenge: string
  resource: string
  scope: string | undefined
}

export function authorizationUrl(request: AuthorizationRequest): string {
  const url = new URL(request.auth.authorizationEndpoint)
  const params: [string, string][] = [
    ['response_type', 'code'],
    ['client_id', request.client.clientId],
    ['code_challenge', request.challenge],
    ['code_challenge_method', 'S256'],
    ['redirect_uri', request.redirectUri],
    ['state', request.state],
    ['resource', request.resource],
  ]
  for (const [name, value] of params) {
    url.searchParams.set(name, value)
  }
  if (request.scope !== undefined && request.scope !== '') {
    url.searchParams.set('scope', request.scope)
  }
  return withOfflineAccess(url.href)
}

/** What a code exchange grants. */
export interface Tokens {
  accessToken: string
  refreshToken: string | undefined
  expiresIn: number | undefined
  scope: string | undefined
}

interface Exchange {
  tokenEndpoint: string
  client: Client
  code: string
  verifier: string
  redirectUri: string
  resource: string
}

/** Trades the code for tokens; a failure names the provider's error code, never a value. */
export async function exchangeCode(exchange: Exchange, fetcher: Fetch): Promise<Tokens> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: exchange.code,
    code_verifier: exchange.verifier,
    redirect_uri: exchange.redirectUri,
    client_id: exchange.client.clientId,
    resource: exchange.resource,
  })
  if (exchange.client.clientSecret !== undefined) {
    form.set('client_secret', exchange.client.clientSecret)
  }
  const res = await fetcher(exchange.tokenEndpoint, {
    method: 'POST',
    headers: { ...postHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null)
  const body: unknown = res === null ? null : await res.json().catch(() => null)
  const json = isRecord(body) ? body : {}
  const accessToken = text(json.access_token)
  if (res?.ok !== true || accessToken === undefined) {
    throw new Error(`The provider refused the sign-in (${errorCode(json, res)})`)
  }
  return {
    accessToken,
    refreshToken: text(json.refresh_token),
    expiresIn: typeof json.expires_in === 'number' ? json.expires_in : undefined,
    scope: text(json.scope),
  }
}
