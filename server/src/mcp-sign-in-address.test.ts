import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CapabilitiesSnapshot, McpAuthStart, McpCallbackAddress, McpServer } from '@seti/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import type * as Capabilities from './capabilities.js'
import type { PublicAccess } from './config.js'
import type * as McpAuth from './mcp-auth.js'
import type * as Direct from './mcp-direct.js'
import { USER_AUTH } from './test-auth.js'

const ACCESS = vi.hoisted((): PublicAccess => ({
  hostname: 'seti.example.com',
  origin: 'https://seti.example.com',
  cloudflare: { team: 'myteam.cloudflareaccess.com', aud: 'a'.repeat(64), allowed: null },
}))

vi.mock('./config.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PUBLIC_ACCESS: ACCESS,
}))

vi.mock('./runner.js', () => ({
  runTurn: () => undefined,
  stopTurn: async () => Promise.resolve(),
  endSession: async () => Promise.resolve(),
  isRunning: () => false,
  registerContextProvider: () => undefined,
  registerSessionMcpServers: () => undefined,
  registerTurnPreface: () => undefined,
  onTurnEnd: () => undefined,
  subscribe: () => () => undefined,
}))

const { MCP_URL, AUTH } = vi.hoisted(() => ({
  MCP_URL: 'https://mail.provider.test/mcp',
  AUTH: 'https://accounts.provider.test',
}))

vi.mock('./capabilities.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Capabilities>()
  const mail: McpServer = {
    name: 'mail',
    status: 'needs-auth',
    scope: 'user',
    source: 'user',
    transport: { type: 'http', target: MCP_URL },
    connector_id: null,
    server_version: null,
    error: null,
    tools: [],
    sign_in: 'required',
  }
  const snapshot = (cwd: string): CapabilitiesSnapshot => ({
    cwd,
    probed_at: '2026-12-15T00:00:00.000Z',
    duration_ms: 1,
    pending_timed_out: false,
    account: { email: null, organization: null, subscription_type: null, api_provider: null },
    servers: [mail],
    skill_groups: [],
    builtin_commands: [],
    subagents: [],
    models: [],
  })
  return {
    ...actual,
    capabilityCache: {
      ...actual.capabilityCache,
      all: () => [],
      refresh: async (cwd: string) => Promise.resolve(snapshot(cwd)),
    },
  }
})

const fallbacks = vi.hoisted(() => [] as string[])

vi.mock('./mcp-auth.js', async (importOriginal) => ({
  ...(await importOriginal<typeof McpAuth>()),
  mcpAuth: {
    start: async (server: string) => {
      fallbacks.push(server)
      return Promise.resolve({ session_id: 's1', authorization_url: 'http://localhost:1/x', callback_expected: true })
    },
  },
}))

/** A provider whose metadata names its sign-in endpoints, and a server with the user's own client. */
vi.mock('./mcp-direct.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Direct>()
  const { createSignInStates } = await import('./mcp-direct-state.js')
  const metadata: Record<string, unknown> = {
    ['https://mail.provider.test/.well-known/oauth-protected-resource/mcp']: {
      resource: MCP_URL,
      authorization_servers: [`${AUTH}/`],
    },
    [`${AUTH}/.well-known/openid-configuration`]: {
      issuer: AUTH,
      authorization_endpoint: `${AUTH}/o/oauth2/v2/auth`,
      token_endpoint: `${AUTH}/token`,
    },
  }
  const fetcher = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : input.toString()
    const body = metadata[url]
    return Promise.resolve(new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200 }))
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-address-'))
  return {
    ...actual,
    directSignIn: actual.createDirectSignIn({
      fetcher,
      credentials: path.join(dir, '.credentials.json'),
      states: createSignInStates(),
      hostConfig: () => ({ mcpServers: { mail: { type: 'http', url: MCP_URL, oauth: { clientId: 'own-client' } } } }),
    }),
  }
})

const app = createApp({ access: ACCESS, verify: async () => Promise.resolve('me@example.com') })

type Headers = Record<string, string>

/** The owner's browser on the public host, through the tunnel with an Access identity. */
const PUBLIC: Headers = {
  host: ACCESS.hostname,
  'cf-ray': '8f00-AMS',
  'cf-connecting-ip': '198.51.100.9',
  'cf-access-jwt-assertion': 'token',
}

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const addressOn = async (headers: Headers) =>
  data<McpCallbackAddress>(await app.request('/api/mcp/auth/address', { headers }))

const start = async (headers: Headers) =>
  app.request('/api/mcp/mail/auth/start', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ return_to: '/#settings/mcp' }),
  })

const sentRedirect = (started: McpAuthStart) => new URL(started.authorization_url).searchParams.get('redirect_uri')

beforeEach(() => {
  fallbacks.length = 0
})

describe('the redirect URI a sign-in sends', () => {
  it('is the one the row shows, on the public host behind Access, for your own client', async () => {
    const shown = await addressOn(PUBLIC)
    expect(shown).toEqual({ redirect_uri: 'https://seti.example.com/api/mcp/auth/callback', refusal: null })
    const started = await data<McpAuthStart>(await start({ ...PUBLIC, origin: ACCESS.origin }))
    expect(started.direct).toBe(true)
    expect(new URL(started.authorization_url).searchParams.get('client_id')).toBe('own-client')
    expect(sentRedirect(started)).toBe(shown.redirect_uri)
    expect(fallbacks).toEqual([])
  })

  it('is the one the row shows on a loopback name providers accept', async () => {
    const local = { host: '127.0.0.1:3006', ...USER_AUTH }
    const shown = await addressOn(local)
    expect(shown.redirect_uri).toBe('http://127.0.0.1:3006/api/mcp/auth/callback')
    const started = await data<McpAuthStart>(await start({ ...local, origin: 'http://127.0.0.1:3006' }))
    expect(sentRedirect(started)).toBe(shown.redirect_uri)
  })

  it('is never sent from seti.localhost for your own client: the start says where to open Seti', async () => {
    const local = { host: 'seti.localhost:3006', ...USER_AUTH }
    const shown = await addressOn(local)
    const refusal =
      'Providers do not accept seti.localhost in a redirect URI. Open Seti on http://localhost:3006 to sign in.'
    expect(shown.refusal).toBe(refusal)
    const res = await start({ ...local, origin: 'http://seti.localhost:3006' })
    expect(res.status).toBe(409)
    expect(await res.text()).toContain(refusal)
    expect(fallbacks).toEqual([])
  })
})
