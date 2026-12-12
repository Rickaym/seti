import fs from 'node:fs'
import http, { type OutgoingHttpHeaders } from 'node:http'
import https from 'node:https'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import tls from 'node:tls'
import type { ReachVia } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from './db.js'
import type { Target } from './egress-answers.js'
import type { EgressPlaceholder } from './egress-placeholders.js'
import { startEgressProxy, type EgressProxy } from './egress-proxy.js'
import { reachedCounter } from './egress-reached.js'
import { loadSandboxCa, type SandboxCa } from './sandbox-ca.js'
import { egressDays } from './store/egress-days.js'

const KEYED_HOST = 'api.keyed.test'
const GITHUB_TOKEN = ['github', 'pat', 'count0123'].join('_')
const SECRET_PATH = '/private/report-2026?token=abc123'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-egress-reached-'))
let ca: SandboxCa
let caPem: string
let standIn: https.Server
let echo: net.Server
let standInPort = 0
let echoPort = 0
let proxies = 0

const listen = async (server: net.Server) => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

beforeAll(async () => {
  ca = await loadSandboxCa(path.join(dir, 'ca'))
  await ca.cover(['keyed.test', 'api.github.com'])
  caPem = fs.readFileSync(path.join(ca.publicDir, 'ca.pem'), 'utf8')
  const contexts = new Map<string, tls.SecureContext>()
  for (const host of [KEYED_HOST, 'api.github.com']) {
    contexts.set(host, await ca.contextFor(host))
  }
  standIn = https.createServer(
    {
      SNICallback: (name, done) => {
        done(null, contexts.get(name))
      },
    },
    (req, res) => {
      req.resume()
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":true}')
      })
    },
  )
  echo = net.createServer((socket) => socket.pipe(socket))
  standInPort = await listen(standIn)
  echoPort = await listen(echo)
})

afterAll(() => {
  standIn.close()
  echo.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const keyed: EgressPlaceholder = {
  name: 'keyed',
  placeholder: `seti-secret-keyed-${'f6'.repeat(16)}`,
  via: 'connection:c-keyed',
  hosts: [KEYED_HOST],
  body: false,
  value: async () => Promise.resolve('value'),
}

interface Counted {
  target: Target
  via: ReachVia
  write: boolean
}

async function proxy(counted: Counted[]): Promise<EgressProxy> {
  return startEgressProxy({
    socketPath: path.join(dir, `proxy-${String(++proxies)}.sock`),
    allowed: async () => Promise.resolve(['api.github.com', '*.tunnel.test']),
    ca,
    credentials: {
      claude: async () => Promise.resolve(null),
      github: async () => Promise.resolve(GITHUB_TOKEN),
      connector: async () => Promise.resolve(null),
    },
    placeholders: () => [keyed],
    onAllowed: (target, via, write) => counted.push({ target, via, write }),
    upstream: {
      address: async (host) =>
        Promise.resolve({ host: '127.0.0.1', port: host.endsWith('.tunnel.test') ? echoPort : standInPort }),
      tls: { ca: caPem },
    },
  })
}

async function connect(running: EgressProxy, authority: string): Promise<{ status: number; socket: Duplex }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: running.socketPath, method: 'CONNECT', path: authority })
    req.on('connect', (res, socket) => {
      resolve({ status: res.statusCode ?? 0, socket })
    })
    req.on('error', reject)
    req.end()
  })
}

/** One HTTPS request through the proxy's interception of the host; resolves with its status. */
async function intercepted(running: EgressProxy, host: string, method: string, headers: OutgoingHttpHeaders) {
  const { socket } = await connect(running, `${host}:443`)
  const secure = tls.connect({ socket, servername: host, ca: caPem })
  return new Promise<number>((resolve, reject) => {
    const req = https.request({ host, path: SECRET_PATH, method, headers, createConnection: () => secure }, (res) => {
      res.resume()
      res.on('end', () => {
        resolve(res.statusCode ?? 0)
      })
    })
    req.on('error', reject)
    req.end(method === 'GET' ? undefined : '{"title":"t"}')
  })
}

describe('what the proxy lets through is counted', () => {
  it('counts a tunnel once, each intercepted request once with its route, and no refusal', async () => {
    const counted: Counted[] = []
    const running = await proxy(counted)
    try {
      const tunnel = await connect(running, 'db.tunnel.test:443')
      expect(tunnel.status).toBe(200)
      tunnel.socket.destroy()
      expect(await intercepted(running, KEYED_HOST, 'GET', {})).toBe(200)
      const write = { authorization: 'Bearer x', 'content-type': 'application/json' }
      expect(await intercepted(running, 'api.github.com', 'POST', write)).toBe(200)
      const refused = await connect(running, 'nope.example.com:443')
      expect(refused.status).toBe(403)
      refused.socket.destroy()
    } finally {
      await running.close()
    }
    expect(counted).toEqual([
      { target: { host: 'db.tunnel.test', port: 443, via: 'allowlist' }, via: 'allowlist', write: false },
      { target: { host: KEYED_HOST, port: 443, via: 'connection:c-keyed' }, via: 'connection:c-keyed', write: false },
      { target: { host: 'api.github.com', port: 443, via: 'github' }, via: 'github', write: true },
    ])
  })

  it('stores one row for an allowed request, with no path, query or header in it', async () => {
    const task = 'egress-reached-proxy'
    const counter = reachedCounter(async (counts) => egressDays.add(task, counts))
    const counting = await startEgressProxy({
      socketPath: path.join(dir, `proxy-${String(++proxies)}.sock`),
      allowed: async () => Promise.resolve([]),
      ca,
      credentials: {
        claude: async () => Promise.resolve(null),
        github: async () => Promise.resolve(null),
        connector: async () => Promise.resolve(null),
      },
      placeholders: () => [keyed],
      onAllowed: counter.count,
      upstream: { address: async () => Promise.resolve({ host: '127.0.0.1', port: standInPort }), tls: { ca: caPem } },
    })
    try {
      expect(await intercepted(counting, KEYED_HOST, 'GET', { 'x-trace': 'trace-777' })).toBe(200)
    } finally {
      await counting.close()
    }
    await counter.flush()
    const rows = await sql<Record<string, unknown>[]>`SELECT * FROM egress_day WHERE task_id = ${task}`
    expect(rows).toEqual([
      expect.objectContaining({ host: KEYED_HOST, port: 443, via: 'connection:c-keyed', requests: 1, writes: 0 }),
    ])
    const stored = JSON.stringify(rows)
    for (const text of ['private', 'report-2026', 'token', 'abc123', 'trace-777']) {
      expect(stored).not.toContain(text)
    }
  })
})
