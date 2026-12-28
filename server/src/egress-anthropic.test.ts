import fs from 'node:fs'
import http, { type IncomingMessage, type OutgoingHttpHeaders } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import tls from 'node:tls'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ANTHROPIC_HOST,
  anthropicRefusal,
  anthropicSigner,
  type AnthropicSigner,
  connectorKey,
  connectorOf,
  MCP_PROXY_HOST,
} from './egress-anthropic.js'
import { modelOnly, type EgressCredentials } from './egress-hosts.js'
import { startEgressProxy, type EgressOptions, type EgressProxy } from './egress-proxy.js'
import { loadSandboxCa, type SandboxCa } from './sandbox-ca.js'

const CLAUDE = 'model-login'
const CONNECTOR = 'connector-login'
const OWN = 'sandbox-own-login'

const api = (method: string, requestPath: string) => ({ host: ANTHROPIC_HOST, method, path: requestPath })
const mcp = (method: string, requestPath: string) => ({ host: MCP_PROXY_HOST, method, path: requestPath })

/** What leaves, by request line, and with which login. */
const SENT: [ReturnType<typeof api>, AnthropicSigner][] = [
  [api('POST', '/v1/messages'), 'claude'],
  [api('POST', '/v1/messages?beta=true'), 'claude'],
  [api('POST', '/v1/messages/count_tokens'), 'claude'],
  [api('POST', '/v1/messages/count_tokens?beta=true'), 'claude'],
  [api('GET', '/api/claude_code/policy_limits'), 'claude'],
  [api('GET', '/api/claude_code/settings'), 'claude'],
  [api('GET', '/v1/mcp_servers'), 'connector'],
  [api('GET', '/v1/mcp_servers?limit=1000&include_additional_installs=true&page=x'), 'connector'],
  [api('GET', '/api/web/domain_info?domain=example.com'), 'none'],
  [api('POST', '/api/eval/sdk-Abc123'), 'none'],
  [api('GET', '/api/directory/server-urls'), 'none'],
  [api('POST', '/api/event_logging/v2/batch'), 'none'],
  [mcp('POST', '/v1/mcp/mcpsrv_01abc'), 'connector'],
  [mcp('GET', '/v1/mcp/mcpsrv_01abc'), 'connector'],
  [mcp('DELETE', '/v1/mcp/mcpsrv_01abc?x=1'), 'connector'],
]

/** What the login opens beyond model calls and connectors, and ways to spell a path as another. */
const REFUSED = [
  api('GET', '/v1/messages'),
  api('PUT', '/v1/messages'),
  api('POST', '/v1/messages/batches'),
  api('GET', '/v1/messages/batches/b_1/results'),
  api('GET', '/v1/models?limit=1000'),
  api('POST', '/v1/complete'),
  api('POST', '/v1/mcp_servers'),
  api('DELETE', '/v1/mcp_servers/mcpsrv_01abc'),
  api('GET', '/v1/files'),
  api('GET', '/v1/files/file_1/content'),
  api('GET', '/v1/code/triggers'),
  api('POST', '/v1/code/triggers'),
  api('POST', '/v1/code/sessions'),
  api('GET', '/v1/sessions'),
  api('GET', '/v1/organizations/api_keys'),
  api('POST', '/v1/oauth/token'),
  api('GET', '/api/oauth/profile'),
  api('GET', '/api/oauth/usage'),
  api('POST', '/api/oauth/claude_cli/create_api_key'),
  api('GET', '/api/claude_cli/bootstrap'),
  api('PUT', '/api/claude_code/settings'),
  api('POST', '/api/claude_code/policy_limits'),
  api('GET', '/api/claude_code/settings/../../oauth/profile'),
  api('GET', '/api/claude_code/skills'),
  api('POST', '/api/web/domain_info'),
  api('POST', '/api/eval/sdk-Abc123/../../oauth/profile'),
  api('POST', '/api/eval/'),
  api('POST', '/api/eval-authed/sdk-Abc123'),
  api('GET', '/'),
  api('POST', '/v1/messages/'),
  api('POST', '//v1/messages'),
  api('POST', '/v1//messages'),
  api('POST', '/v1/./messages'),
  api('POST', '/v1/messages/../code/triggers'),
  api('POST', '/v1/code/triggers/../../messages'),
  api('POST', '/v1/messages/%2e%2e/code/triggers'),
  api('POST', '/v1/messages%2f..%2fcode%2ftriggers'),
  api('POST', '/v1/%6dessages'),
  api('POST', '/V1/Messages'),
  api('POST', '/v1/messages;x=1'),
  api('POST', '/v1/messages#x'),
  api('POST', String.raw`/v1/messages\..\code`),
  api('POST', `https://${ANTHROPIC_HOST}/v1/messages`),
  api('POST', `//${ANTHROPIC_HOST}/v1/messages`),
  api('post', '/v1/messages'),
  api('GET', '/v1/mcp_servers/../files'),
  api('GET', '/v1/mcp_servers%2f..%2ffiles'),
  api('POST', '/v1/mcp/mcpsrv_01abc'),
  mcp('POST', '/v1/messages'),
  mcp('GET', '/v1/mcp_servers'),
  mcp('PUT', '/v1/mcp/mcpsrv_01abc'),
  mcp('POST', '/'),
  mcp('POST', '/v1/mcp/'),
  mcp('POST', '/v1/mcp/other_01abc'),
  mcp('POST', '/v1/mcp/01234567-89ab-cdef-0123-456789abcdef'),
  mcp('POST', '/v1/mcp/mcpsrv_01abc/'),
  mcp('POST', '/v1/mcp/mcpsrv_01abc/tools'),
  mcp('POST', '/v1/mcp/mcpsrv_01abc/../mcpsrv_01off'),
  mcp('POST', '//v1/mcp/mcpsrv_01abc'),
  mcp('POST', '/v1/mcp/%6dcpsrv_01abc'),
  mcp('POST', '/v1/mcp/mcpsrv%5f01abc'),
  mcp('POST', '/v1/mcp/mcpsrv_01abc%2f..'),
  mcp('POST', '/v1/mcp/mcpsrv_01abc#x'),
  mcp('POST', `https://${MCP_PROXY_HOST}/v1/mcp/mcpsrv_01abc`),
]

const line = ({ host, method, path: at }: ReturnType<typeof api>) => `${method} ${host} ${at}`

describe('the login a request to Anthropic leaves with', () => {
  it.each(SENT.map(([request, signer]) => [line(request), request, signer] as const))(
    '%s',
    (_line, request, signer) => {
      expect(anthropicSigner(request)).toBe(signer)
      expect(anthropicRefusal(request)).toBeNull()
    },
  )

  it.each(REFUSED.map((request) => [line(request), request] as const))(
    'is none for %s, never sent',
    (_line, request) => {
      expect(anthropicSigner(request)).toBeNull()
      expect(anthropicRefusal(request)).toContain('permission_error')
    },
  )

  it('leaves other hosts alone', () => {
    const elsewhere = { host: 'api.example.test', method: 'POST', path: '/v1/messages' }
    expect(anthropicSigner(elsewhere)).toBeNull()
    expect(anthropicRefusal(elsewhere)).toBeNull()
  })
})

describe('the connector a request is for', () => {
  it('reads both prefixes of an id as the one connector', () => {
    expect(connectorOf(MCP_PROXY_HOST, '/v1/mcp/mcpsrv_01off?x=1')).toBe('mcpsrv_01off')
    expect(connectorOf(MCP_PROXY_HOST, '/v1/mcp/mcprs_01off')).toBe('mcpsrv_01off')
    expect(connectorKey('mcprs_01off')).toBe('mcpsrv_01off')
    expect(connectorOf(ANTHROPIC_HOST, '/v1/mcp/mcpsrv_01off')).toBeNull()
  })
})

describe('the proxy toward Anthropic', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-anthropic-'))
  let ca: SandboxCa
  let caPem = ''
  let upstream: https.Server
  let port = 0
  let started = 0
  let running: EgressProxy
  const seen: { line: string; headers: IncomingMessage['headers'] }[] = []
  const token = (value: string | null) => async () => Promise.resolve(value)
  const both: EgressCredentials = { claude: token(CLAUDE), github: token(null), connector: token(CONNECTOR) }

  async function start(credentials: EgressCredentials, extra: Partial<EgressOptions> = {}): Promise<EgressProxy> {
    return startEgressProxy({
      allowed: async () => Promise.resolve([]),
      ...extra,
      socketPath: path.join(dir, `proxy-${String(++started)}.sock`),
      ca,
      credentials,
      upstream: { address: async () => Promise.resolve({ host: '127.0.0.1', port }), tls: { ca: caPem } },
    })
  }

  async function tunnel(socketPath: string, host: string): Promise<tls.TLSSocket> {
    const socket = await new Promise<Duplex>((resolve, reject) => {
      const req = http.request({ socketPath, method: 'CONNECT', path: `${host}:443` })
      req.on('connect', (_res, opened) => {
        resolve(opened)
      })
      req.on('error', reject)
      req.end()
    })
    return tls.connect({ socket, servername: host, ca: caPem })
  }

  /** The status the sandbox gets for a request over CONNECT that carries logins of its own. */
  async function send(
    socketPath: string,
    { host, method, path: at }: ReturnType<typeof api>,
    headers: OutgoingHttpHeaders = {},
  ): Promise<number> {
    const secure = await tunnel(socketPath, host)
    const own = { authorization: `Bearer ${OWN}`, 'x-api-key': OWN, cookie: `sessionKey=${OWN}` }
    return new Promise((resolve, reject) => {
      const req = https.request(
        { host, method, path: at, headers: { ...own, ...headers }, createConnection: () => secure },
        (res) => {
          res.resume()
          res.on('end', () => {
            resolve(res.statusCode ?? 0)
          })
        },
      )
      req.on('upgrade', (res, socket) => {
        socket.destroy()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end()
    })
  }

  beforeAll(async () => {
    ca = await loadSandboxCa(path.join(dir, 'ca'))
    caPem = fs.readFileSync(path.join(ca.publicDir, 'ca.pem'), 'utf8')
    const contexts = new Map(
      await Promise.all(
        [ANTHROPIC_HOST, MCP_PROXY_HOST].map(async (host) => [host, await ca.contextFor(host)] as const),
      ),
    )
    upstream = https.createServer(
      {
        SNICallback: (name, done) => {
          done(null, contexts.get(name))
        },
      },
      (req, res) => {
        seen.push({
          line: `${String(req.method)} ${String(req.headers.host)} ${String(req.url)}`,
          headers: req.headers,
        })
        res.end('{}')
      },
    )
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    port = (upstream.address() as AddressInfo).port
    running = await start(both, { connectorAllowed: (id) => id !== 'mcpsrv_01off' })
  })

  beforeEach(() => {
    seen.length = 0
  })

  afterAll(async () => {
    await running.close()
    upstream.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('sends each allowed request with its own login and never one the sandbox set', async () => {
    const logins = { claude: `Bearer ${CLAUDE}`, connector: `Bearer ${CONNECTOR}`, none: undefined }
    for (const [request, signer] of SENT) {
      seen.length = 0
      expect(await send(running.socketPath, request), line(request)).toBe(200)
      expect(seen.map((each) => each.line)).toEqual([line(request)])
      expect(seen[0]?.headers.authorization, line(request)).toBe(logins[signer])
      expect(JSON.stringify(seen)).not.toContain(OWN)
    }
  })

  it('answers every other request itself with 403 and sends nothing', async () => {
    for (const request of REFUSED.filter(({ method }) => method !== 'post')) {
      expect(await send(running.socketPath, request), line(request)).toBe(403)
    }
    expect(seen).toEqual([])
  })

  it('refuses the same paths through ANTHROPIC_BASE_URL', async () => {
    const plain = async (method: string, at: string) =>
      new Promise<number>((resolve, reject) => {
        const req = http.request({ socketPath: running.socketPath, method, path: at }, (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
        req.on('error', reject)
        req.end()
      })
    expect(await plain('POST', '/v1/messages?beta=true')).toBe(200)
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${CLAUDE}`)
    for (const at of ['/v1/files', '/api/oauth/profile', '//v1/messages', '/v1/messages/../files']) {
      expect(await plain('POST', at), at).toBe(403)
    }
    expect(seen).toHaveLength(1)
  })

  it('refuses a connector the agent turned off under every spelling of its id', async () => {
    for (const at of ['/v1/mcp/mcpsrv_01off', '/v1/mcp/mcprs_01off', '/v1/mcp/mcpsrv_01off?x=1']) {
      expect(await send(running.socketPath, mcp('POST', at)), at).toBe(403)
    }
    expect(seen).toEqual([])
    expect(await send(running.socketPath, mcp('POST', '/v1/mcp/mcpsrv_01on'))).toBe(200)
  })

  it('refuses a protocol upgrade, which would leave the connector check behind', async () => {
    const upgrade = { connection: 'Upgrade', upgrade: 'websocket' }
    for (const request of [
      mcp('GET', '/v1/mcp/mcpsrv_01off'),
      mcp('GET', '/v1/mcp/mcpsrv_01on'),
      api('GET', '/v1/x'),
    ]) {
      expect(await send(running.socketPath, request, upgrade), line(request)).toBe(403)
    }
    expect(seen).toEqual([])
  })

  it('never puts the Claude login on a connector request when there is no connector login', async () => {
    const tokenOnly = await start({ ...both, connector: token(null) })
    expect(await send(tokenOnly.socketPath, mcp('POST', '/v1/mcp/mcpsrv_01on'))).toBe(401)
    expect(await send(tokenOnly.socketPath, api('GET', '/v1/mcp_servers'))).toBe(401)
    expect(seen).toEqual([])
    expect(await send(tokenOnly.socketPath, api('POST', '/v1/messages'))).toBe(200)
    await tokenOnly.close()
  })

  it('gives a model-only proxy model calls and no connector or connector list', async () => {
    const { credentials, connectorAllowed } = modelOnly(token(CLAUDE))
    const only = await start(credentials, { connectorAllowed })
    expect(await send(only.socketPath, api('POST', '/v1/messages'))).toBe(200)
    expect(await send(only.socketPath, mcp('POST', '/v1/mcp/mcpsrv_01on'))).toBe(403)
    expect(await send(only.socketPath, api('GET', '/v1/mcp_servers'))).toBe(401)
    expect(seen.map((each) => each.line)).toEqual([line(api('POST', '/v1/messages'))])
    await only.close()
  })
})
