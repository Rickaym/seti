import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import tls from 'node:tls'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { BODY_LIMIT } from './egress-body.js'
import type { EgressPlaceholder } from './egress-placeholders.js'
import { startEgressProxy, type EgressProxy } from './egress-proxy.js'
import { loadSandboxCa } from './sandbox-ca.js'

const HOST = 'api.github.com'
const PLAIN_HOST = 'plain.test'
const TOKEN = ['github', 'fake', 'Qm7'].join('-')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-egress-framing-'))
let caPem: string
let secureUpstream: https.Server
let plainUpstream: http.Server
let running: EgressProxy
let held = false

/** Every request the upstreams read, as they told them apart. */
let seen: { line: string; signed: boolean; body: string }[] = []

/** Makes the proxy read bodies toward the host for this name, so it plans them as held or watched. */
const entry: EgressPlaceholder = {
  name: 'site_login',
  placeholder: `seti-secret-site_login-${'e5'.repeat(16)}`,
  via: 'connection:test',
  hosts: [HOST, PLAIN_HOST],
  body: false,
  value: async () => Promise.resolve('unused'),
}

function record(req: http.IncomingMessage, res: http.ServerResponse): void {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    const signed = (req.headers.authorization ?? '').includes(TOKEN)
    seen.push({ line: `${req.method ?? ''} ${req.url ?? ''}`, signed, body: Buffer.concat(chunks).toString() })
    res.end('ok')
  })
}

const listen = async (server: http.Server | https.Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

beforeAll(async () => {
  const ca = await loadSandboxCa(path.join(dir, 'ca'))
  caPem = fs.readFileSync(path.join(ca.publicDir, 'ca.pem'), 'utf8')
  const context = await ca.contextFor(HOST)
  secureUpstream = https.createServer(
    {
      SNICallback: (_name, done) => {
        done(null, context)
      },
    },
    record,
  )
  plainUpstream = http.createServer(record)
  const ports = { secure: await listen(secureUpstream), plain: await listen(plainUpstream) }
  running = await startEgressProxy({
    socketPath: path.join(dir, 'proxy.sock'),
    allowed: async () => Promise.resolve([HOST, `${PLAIN_HOST}:80`]),
    ca,
    credentials: {
      claude: async () => Promise.resolve(null),
      github: async () => Promise.resolve(TOKEN),
      connector: async () => Promise.resolve(null),
    },
    placeholders: () => (held ? [entry] : []),
    upstream: {
      address: async (host) =>
        Promise.resolve({ host: '127.0.0.1', port: host === PLAIN_HOST ? ports.plain : ports.secure }),
      tls: { ca: caPem },
    },
  })
})

afterAll(async () => {
  await running.close()
  secureUpstream.close()
  plainUpstream.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
  seen = []
  held = false
})

async function connect(): Promise<Duplex> {
  const tunnel = await new Promise<Duplex>((resolve, reject) => {
    const req = http.request({ socketPath: running.socketPath, method: 'CONNECT', path: `${HOST}:443` })
    req.on('connect', (_res, socket) => {
      resolve(socket)
    })
    req.on('error', reject)
    req.end()
  })
  return tls.connect({ socket: tunnel, servername: HOST, ca: caPem })
}

/** Writes these bytes to the proxy and waits for the head of one answer. */
async function send(socket: Duplex, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    socket.once('data', (chunk: Buffer) => {
      socket.destroy()
      resolve(chunk.toString())
    })
    socket.on('error', reject)
    socket.write(text)
  })
}

const chunked = (method: string, target: string, host: string, body: string) =>
  `${method} ${target} HTTP/1.1\r\nHost: ${host}\r\nTransfer-Encoding: chunked\r\n\r\n` +
  `${Buffer.byteLength(body).toString(16)}\r\n${body}\r\n0\r\n\r\n`

const inner = (host: string) => `PUT /repos/o/r/pulls/1/merge HTTP/1.1\r\nHost: ${host}\r\nX-Rest: `

describe('a request with a chunked body', () => {
  it.each(['GET', 'DELETE', 'HEAD', 'OPTIONS'])('stays one request upstream when it is a %s', async (method) => {
    const body = inner(HOST)
    const first = await send(await connect(), chunked(method, '/user', HOST, body))
    expect(first).toContain('200')
    await send(await connect(), `GET /rate_limit HTTP/1.1\r\nHost: ${HOST}\r\n\r\n`)
    expect(seen).toEqual([
      { line: `${method} /user`, signed: true, body },
      { line: 'GET /rate_limit', signed: true, body: '' },
    ])
  })

  it('stays one request when its body is watched for a placeholder past the limit', async () => {
    held = true
    const body = inner(HOST).padEnd(BODY_LIMIT + 4096, 'a')
    expect(await send(await connect(), chunked('GET', '/user', HOST, body))).toContain('200')
    expect(seen).toEqual([{ line: 'GET /user', signed: true, body }])
  })

  it('stays one request over plain http too', async () => {
    const body = inner(PLAIN_HOST)
    const answer = await send(
      net.connect(running.socketPath),
      chunked('GET', `http://${PLAIN_HOST}/a`, PLAIN_HOST, body),
    )
    expect(answer).toContain('200')
    expect(seen).toEqual([{ line: 'GET /a', signed: false, body }])
  })
})
