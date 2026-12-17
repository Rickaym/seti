import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { paths } from './env.js'

/** The consent page offers Approve and Deny, which send the browser back; `hold` offers neither. */
export interface FakeOAuthOptions {
  registration: 'any' | 'loopback-only'
  authorize: 'approve' | 'hold'
  /** The name it is reached by; `localhost` makes it another site than Seti on 127.0.0.1. */
  host?: 'localhost' | '127.0.0.1'
}

/** One request the provider saw: its path, query, body and when it came. */
interface SeenRequest {
  path: string
  query: URLSearchParams
  body: string
  at: number
}

export interface FakeOAuth {
  name: string
  url: string
  seen: SeenRequest[]
  /** Puts the server back into the config, which Claude Code may rewrite as it starts. */
  ensure: () => void
  close: () => Promise<void>
}

/** What a server that accepts only native apps' loopback callbacks lets a client register. */
const loopback = (uri: unknown) =>
  typeof uri === 'string' && /^http:\/\/(localhost|127\.0\.0\.1):\d+\/callback$/.test(uri)

type Handler = (req: http.IncomingMessage, url: URL, body: string, res: http.ServerResponse) => void

const json = (res: http.ServerResponse, status: number, body: unknown, headers: http.OutgoingHttpHeaders = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

function mcp(req: http.IncomingMessage, base: string, body: string, res: http.ServerResponse) {
  if (req.headers.authorization !== 'Bearer e2e-access') {
    const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`
    json(res, 401, { error: 'unauthorized' }, { 'www-authenticate': challenge })
    return
  }
  const message = JSON.parse(body === '' ? '{}' : body) as { id?: unknown; method?: string; params?: unknown }
  if (message.id === undefined) {
    res.writeHead(202).end()
    return
  }
  const version = (message.params as { protocolVersion?: string } | undefined)?.protocolVersion ?? '2025-06-18'
  const result =
    message.method === 'initialize'
      ? { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'e2e-oauth', version: '1' } }
      : { tools: [] }
  json(res, 200, { jsonrpc: '2.0', id: message.id, result })
}

function routes(base: string, options: FakeOAuthOptions): Record<string, Handler> {
  return {
    '/.well-known/oauth-protected-resource/mcp': (_req, _url, _body, res) => {
      json(res, 200, { resource: `${base}/mcp`, authorization_servers: [base] })
    },
    '/.well-known/oauth-authorization-server': (_req, _url, _body, res) => {
      json(res, 200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        code_challenge_methods_supported: ['S256'],
        response_types_supported: ['code'],
        token_endpoint_auth_methods_supported: ['none'],
      })
    },
    '/register': (_req, _url, body, res) => {
      const input = JSON.parse(body) as { redirect_uris?: unknown[] }
      const refused = options.registration === 'loopback-only' && !(input.redirect_uris ?? []).every(loopback)
      if (refused) {
        json(res, 400, { error: 'invalid_redirect_uri' })
        return
      }
      json(res, 201, { ...input, client_id: 'e2e-client' })
    },
    '/authorize': (_req, url, _body, res) => {
      const back = new URL(url.searchParams.get('redirect_uri') ?? '')
      back.searchParams.set('code', 'e2e-code')
      back.searchParams.set('state', url.searchParams.get('state') ?? '')
      const denied = new URL(back.href)
      denied.searchParams.delete('code')
      denied.searchParams.set('error', 'access_denied')
      const choices =
        options.authorize === 'approve' ? `<a href="${back.href}">Approve</a> <a href="${denied.href}">Deny</a>` : ''
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<h1>Approve e2e access</h1>${choices}`)
    },
    '/token': (_req, _url, _body, res) => {
      json(res, 200, { access_token: 'e2e-access', refresh_token: 'e2e-refresh', expires_in: 3600 })
    },
    '/mcp': (req, _url, body, res) => {
      mcp(req, base, body, res)
    },
  }
}

const configFile = () => path.join(paths.home, '.claude.json')

function setServer(name: string, entry: unknown) {
  const text = fs.existsSync(configFile()) ? fs.readFileSync(configFile(), 'utf8') : '{}'
  const config = JSON.parse(text) as { mcpServers?: Record<string, unknown> }
  const others = Object.entries(config.mcpServers ?? {}).filter(([key]) => key !== name)
  const servers = Object.fromEntries(entry === undefined ? others : [...others, [name, entry]])
  fs.writeFileSync(configFile(), JSON.stringify({ ...config, mcpServers: servers }, null, 2))
}

/** A provider and MCP server on loopback, added to the user's Claude Code config under `name`. */
export async function startFakeOAuth(name: string, options: FakeOAuthOptions): Promise<FakeOAuth> {
  const seen: SeenRequest[] = []
  let handlers: Record<string, Handler> = {}
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const body = Buffer.concat(chunks).toString('utf8')
      seen.push({ path: url.pathname, query: url.searchParams, body, at: Date.now() })
      const handler = handlers[url.pathname]
      if (handler === undefined) {
        json(res, 404, {})
        return
      }
      handler(req, url, body, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://${options.host ?? '127.0.0.1'}:${String((server.address() as AddressInfo).port)}`
  handlers = routes(base, options)
  const ensure = () => {
    setServer(name, { type: 'http', url: `${base}/mcp` })
  }
  ensure()
  return {
    name,
    url: base,
    seen,
    ensure,
    close: async () => {
      setServer(name, undefined)
      server.closeAllConnections()
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
      })
    },
  }
}

/** The sign-in Seti stored for a server, as Claude Code reads it; undefined when there is none. */
export function storedSignIn(name: string): Record<string, unknown> | undefined {
  const file = path.join(paths.claudeHome, '.credentials.json')
  if (!fs.existsSync(file)) {
    return undefined
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { mcpOAuth?: Record<string, Record<string, unknown>> }
  return Object.entries(data.mcpOAuth ?? {}).find(([key]) => key.startsWith(`${name}|`))?.[1]
}
