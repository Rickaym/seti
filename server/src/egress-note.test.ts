import fs from 'node:fs'
import http, { type OutgoingHttpHeaders } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import tls from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NOTE_HEADER } from './egress-note.js'
import { startEgressProxy, type EgressProxy } from './egress-proxy.js'
import { loadSandboxCa, type SandboxCa } from './sandbox-ca.js'

const SIGNED = 'signed.note.test'
const KEYED = 'keyed.note.test'
const TOKEN = ['sign', 'in', 'Qz7'].join('-')
const VALUE = ['key', 'value', 'Wm2'].join('-')
const HOLDER = `seti-secret-staging_key-${'a7'.repeat(16)}`

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-egress-note-'))
let ca: SandboxCa
let caPem: string
let standIn: https.Server
let running: EgressProxy
const none = async () => Promise.resolve(null)

beforeAll(async () => {
  ca = await loadSandboxCa(path.join(dir, 'ca'))
  await ca.cover(['note.test'])
  caPem = fs.readFileSync(path.join(ca.publicDir, 'ca.pem'), 'utf8')
  const contexts = new Map([
    [SIGNED, await ca.contextFor(SIGNED)],
    [KEYED, await ca.contextFor(KEYED)],
  ])
  const sni = (name: string, done: (error: Error | null, context?: tls.SecureContext) => void) => {
    done(null, contexts.get(name))
  }
  standIn = https.createServer({ SNICallback: sni }, (req, res) => {
    res.writeHead(req.url === '/strict' ? 401 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ authorization: req.headers.authorization ?? null }))
  })
  await new Promise<void>((resolve) => standIn.listen(0, '127.0.0.1', resolve))
  const port = (standIn.address() as AddressInfo).port
  running = await startEgressProxy({
    socketPath: path.join(dir, 'proxy.sock'),
    allowed: async () => Promise.resolve([]),
    ca,
    credentials: { claude: none, github: none, connector: none },
    rules: () => [
      {
        hosts: [SIGNED],
        port: 443,
        header: 'authorization',
        source: "the host's sign-in to an MCP server on this host",
        via: 'mcp',
        value: async () => Promise.resolve(`Bearer ${TOKEN}`),
      },
    ],
    placeholders: () => [
      {
        name: 'staging_key',
        placeholder: HOLDER,
        via: 'connection:test',
        hosts: [KEYED],
        body: false,
        value: async () => Promise.resolve(VALUE),
      },
    ],
    upstream: { address: async () => Promise.resolve({ host: '127.0.0.1', port }), tls: { ca: caPem } },
  })
})

afterAll(async () => {
  await running.close()
  standIn.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A GET through the proxy's interception of `host`, with the answer's status, note and body. */
async function get(host: string, route: string, headers: OutgoingHttpHeaders) {
  const socket = await new Promise<Duplex>((resolve, reject) => {
    const req = http.request({ socketPath: running.socketPath, method: 'CONNECT', path: `${host}:443` })
    req.on('connect', (_res, tunnel) => {
      resolve(tunnel)
    })
    req.on('error', reject)
    req.end()
  })
  const secure = tls.connect({ socket, servername: host, ca: caPem })
  return new Promise<{ status: number; note: string | undefined; body: string }>((resolve, reject) => {
    const req = https.request({ host, path: route, headers, createConnection: () => secure }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => (body += chunk.toString()))
      res.on('end', () => {
        const note = res.headers[NOTE_HEADER]
        resolve({ status: res.statusCode ?? 0, note: typeof note === 'string' ? note : undefined, body })
      })
    })
    req.on('error', reject)
    req.end()
  })
}

describe("the proxy's note on what it put on a request", () => {
  it('says a sign-in replaced the Authorization the agent sent, and that a refusal is not for retrying', async () => {
    const ok = await get(SIGNED, '/api/v2/workspaces', { authorization: 'Bearer garbage' })
    expect(ok.status).toBe(200)
    expect(JSON.parse(ok.body)).toEqual({ authorization: `Bearer ${TOKEN}` })
    expect(ok.note).toBe(
      "Seti's proxy set authorization from the host's sign-in to an MCP server on this host, in place of any you sent.",
    )
    const refused = await get(SIGNED, '/strict', {})
    expect(refused.status).toBe(401)
    expect(refused.note).toContain('the host refused it, so tell the user instead of retrying')
    expect(`${String(ok.note)} ${String(refused.note)}`).not.toContain(TOKEN)
  })

  it('names the connection whose swapped value the host refused, and where the user replaces it', async () => {
    const refused = await get(KEYED, '/strict', { authorization: `Bearer ${HOLDER}` })
    expect(refused.status).toBe(401)
    expect(refused.note).toBe(
      "Seti's proxy swapped in the value of staging_key and the host refused it: the value is wrong, expired " +
        'or lacks access, and only the user can replace it in Settings, Connections.',
    )
    expect(refused.note).not.toContain(VALUE)
  })

  it('adds nothing where the host took the value, or the proxy put nothing on the request', async () => {
    expect((await get(KEYED, '/', { authorization: `Bearer ${HOLDER}` })).note).toBeUndefined()
    const own = await get(KEYED, '/strict', { authorization: 'Bearer own' })
    expect(own).toMatchObject({ status: 401, note: undefined })
    expect(JSON.parse(own.body)).toEqual({ authorization: 'Bearer own' })
  })
})
