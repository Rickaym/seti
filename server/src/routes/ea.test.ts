import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { credential } from '../credentials.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'

interface Seen {
  method: string
  url: string
  headers: http.IncomingHttpHeaders
  body: string
}

interface Reply {
  status: number
  body: string
  type?: string
  /** Sent after `body` once this settles, then the answer ends. */
  rest?: { after: Promise<void>; body: string }
}

const seen: Seen[] = []
const closed: string[] = []
const replies = new Map<string, Reply>()

const bot = http.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    const entry = { method: req.method ?? '', url: req.url ?? '', headers: req.headers }
    seen.push({ ...entry, body: Buffer.concat(chunks).toString('utf8') })
    const reply = replies.get(`${entry.method} ${entry.url}`) ?? { status: 404, body: '{"detail":"Not Found"}' }
    res.writeHead(reply.status, { 'content-type': reply.type ?? 'application/json', 'set-cookie': 'bot=1' })
    res.on('close', () => {
      closed.push(`${entry.method} ${entry.url}`)
    })
    const { rest } = reply
    if (rest === undefined) {
      res.end(reply.body)
      return
    }
    res.write(reply.body)
    void rest.after.then(() => res.end(rest.body))
  })
})

const scratch = fs.mkdtempSync(join(os.tmpdir(), 'seti-ea-relay-'))
const SOCKET = join(scratch, 'ea.sock')
const NONE = join(scratch, 'none.sock')

let app: ReturnType<typeof createApp>
const { sendRaw } = userApi(() => app)
let downApp: ReturnType<typeof createApp>

beforeAll(async () => {
  await new Promise<void>((resolve) => bot.listen(SOCKET, resolve))
  fs.chmodSync(SOCKET, 0o600)
  app = createApp({ access: null, verify: null }, SOCKET)
  downApp = createApp({ access: null, verify: null }, NONE)
})

afterAll(async () => {
  await new Promise((resolve) => bot.close(resolve))
  fs.rmSync(scratch, { recursive: true, force: true })
})

beforeEach(() => {
  seen.length = 0
  closed.length = 0
  replies.clear()
})

const LOCAL = { host: 'seti.localhost:3006', ...USER_AUTH, origin: 'http://seti.localhost:3006' }

async function send(target: ReturnType<typeof createApp>, method: string, path: string, body?: string) {
  return target.request(`/api/ea${path}`, {
    method,
    headers: {
      ...LOCAL,
      cookie: 'session=secret',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body }),
  })
}

const OFFER =
  '{"sdp":"v=0\\r\\no=- 1 2 IN IP4 127.0.0.1\\r\\n",  "type":"offer","pc_id":null,"restart_pc":false,"requestData":{"a":1}}'
const PATCH =
  '{"pc_id":"pc-1","candidates":[{"candidate":"candidate:1 1 udp 1 10.0.0.1 5000 typ host","sdp_mid":"0","sdp_mline_index":0}]}'

describe('EA proxy with the bot up', () => {
  it('passes health and ICE answers through without caching', async () => {
    const health = '{"ok":true,"configured":false,"missing":["DEEPGRAM_API_KEY"],"model":null,"turn":false}'
    replies.set('GET /health', { status: 200, body: health })
    replies.set('GET /ice', { status: 200, body: '{"iceServers":[{"urls":"stun:stun.cloudflare.com:3478"}]}' })

    const res = await send(app, 'GET', '/health')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(await res.text()).toBe(health)

    const ice = await send(app, 'GET', '/ice')
    expect(await ice.json()).toEqual({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] })
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /health', 'GET /ice'])
    expect(seen[0]?.headers.cookie).toBeUndefined()
    expect(seen.map((r) => r.headers.authorization)).toEqual(
      Array(2).fill(`Bearer ${credential('local-token-ea') ?? ''}`),
    )
  })

  it("relays the EA's tool list and refuses one it cannot read", async () => {
    const tools = [{ name: 'stop_task', area: 'Agents', summary: 'Stop a task.', gate: 'asks' }]
    replies.set('GET /tools', { status: 200, body: JSON.stringify({ tools, args: { secret: 1 } }) })
    const res = await send(app, 'GET', '/tools')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ data: { tools }, meta: {} })

    replies.set('GET /tools', { status: 200, body: '{"tools":[{"name":"stop_task","gate":"sometimes"}]}' })
    const bad = await send(app, 'GET', '/tools')
    expect(bad.status).toBe(502)
    expect(((await bad.json()) as { error: { detail: string } }).error.detail).toMatch(/cannot read/)
  })

  it("relays the EA's prompt to the user only and refuses one it cannot read", async () => {
    const part = { key: 'base', label: 'Base prompt', about: 'Every turn', text: 'You are the EA.', chars: 15 }
    const prompt = { commit: 'abc123', parts: [{ ...part, per_turn: false, built_at: null }] }
    replies.set('GET /prompt', { status: 200, body: JSON.stringify({ ...prompt, token: 'x' }) })
    const res = await send(app, 'GET', '/prompt')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ data: prompt, meta: {} })

    const asEa = await sendRaw('GET', '/ea/prompt', undefined, { ...LOCAL, ...EA_AUTH })
    expect(asEa.status).toBe(403)
    expect(seen).toHaveLength(1)

    replies.set('GET /prompt', { status: 200, body: '{"commit":null,"parts":[{"key":"secret"}]}' })
    const bad = await send(app, 'GET', '/prompt')
    expect(bad.status).toBe(502)
    expect(((await bad.json()) as { error: { detail: string } }).error.detail).toMatch(/a prompt Seti cannot read/)
  })

  it('forwards the offer body byte for byte and returns the answer', async () => {
    const answer = '{"sdp":"v=0\\r\\n","type":"answer","pc_id":"pc-1"}'
    replies.set('POST /offer', { status: 200, body: answer })
    const res = await send(app, 'POST', '/offer', OFFER)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(answer)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/offer', body: OFFER })
    expect(seen[0]?.headers['content-type']).toBe('application/json')
    expect(seen[0]?.headers.host).toBe('localhost')
    expect(seen[0]?.headers.origin).toBeUndefined()
  })

  it('forwards trickled ICE candidates with PATCH', async () => {
    replies.set('PATCH /offer', { status: 200, body: '{"status":"success"}' })
    const res = await send(app, 'PATCH', '/offer', PATCH)
    expect(res.status).toBe(200)
    expect(seen[0]).toMatchObject({ method: 'PATCH', url: '/offer', body: PATCH })
  })

  it('passes error statuses from the bot through', async () => {
    replies.set('POST /offer', { status: 500, body: '{"detail":"no keys"}' })
    const res = await send(app, 'POST', '/offer', OFFER)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ detail: 'no keys' })
  })

  it('rejects malformed bodies without calling the bot', async () => {
    const offer = await send(app, 'POST', '/offer', '{"sdp":"","type":"offer"}')
    expect(offer.status).toBe(400)
    const patch = await send(app, 'PATCH', '/offer', '{"candidates":[]}')
    expect(patch.status).toBe(400)
    const answer = await send(app, 'POST', '/offer', '{"sdp":"v=0","type":"answer"}')
    expect(answer.status).toBe(400)
    const zone = JSON.stringify({ sdp: 'v=0', type: 'offer', requestData: { timezone: 'x'.repeat(65) } })
    expect((await send(app, 'POST', '/offer', zone)).status).toBe(400)
    expect(seen).toEqual([])
  })

  it('streams a chat reply as it comes and audits the typed message', async () => {
    let finish: () => void = () => undefined
    const after = new Promise<void>((resolve) => {
      finish = resolve
    })
    const first = 'event: text\ndata: {"delta": "Two tasks"}\n\n'
    const rest = 'event: done\ndata: {"ids": [7]}\n\n'
    replies.set('POST /chat', { status: 200, body: first, type: 'text/event-stream', rest: { after, body: rest } })

    const body = JSON.stringify({ text: '  What is running?  ', requestData: { timezone: 'Europe/Berlin' } })
    const res = await send(app, 'POST', '/chat', body)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    expect(res.headers.get('cache-control')).toBe('no-store')
    const reader = (res.body as ReadableStream<Uint8Array> | null)?.getReader()
    const decoder = new TextDecoder()
    const chunk = await reader?.read()
    expect(decoder.decode(chunk?.value)).toBe(first)
    finish()
    let tail = ''
    for (let next = await reader?.read(); next !== undefined && !next.done; next = await reader?.read()) {
      tail += decoder.decode(next.value)
    }
    expect(tail).toBe(rest)

    expect(JSON.parse(seen[0]?.body ?? '')).toEqual({
      text: 'What is running?',
      requestData: { timezone: 'Europe/Berlin' },
    })
    expect(await auditEvents.latest('ea.chat_message')).toMatchObject({
      actor: 'user',
      subject_type: 'ea',
      summary: 'Sent the EA "What is running?"',
      detail: { text: 'What is running?' },
    })
  })

  it('stops the reply at the bot when the browser leaves', async () => {
    const hold = new Promise<void>(() => undefined)
    replies.set('POST /chat', {
      status: 200,
      body: 'event: text\ndata: {"delta": "Thinking"}\n\n',
      type: 'text/event-stream',
      rest: { after: hold, body: '' },
    })
    const res = await send(app, 'POST', '/chat', '{"text":"Plan my day"}')
    const reader = res.body?.getReader()
    await reader?.read()
    await reader?.cancel()
    await expect.poll(() => closed).toContain('POST /chat')
  })

  it('audits no message the bot turned away and never forwards a bad one', async () => {
    const before = await auditEvents.latest('ea.chat_message')
    replies.set('POST /chat', { status: 503, body: '{"error":{"title":"The EA is not configured","detail":"x"}}' })
    expect((await send(app, 'POST', '/chat', '{"text":"Hello"}')).status).toBe(503)
    for (const bad of ['{"text":"   "}', '{}', JSON.stringify({ text: 'x'.repeat(8001) })]) {
      expect((await send(app, 'POST', '/chat', bad)).status).toBe(400)
    }
    expect(seen).toHaveLength(1)
    expect(await auditEvents.latest('ea.chat_message')).toEqual(before)
  })

  it('answers a repeated typed message with the first reply and sends the EA nothing more', async () => {
    let finish: () => void = () => undefined
    const after = new Promise<void>((resolve) => {
      finish = resolve
    })
    replies.set('POST /chat', {
      status: 200,
      body: 'event: text\ndata: {"delta": "Hi"}\n\n',
      type: 'text/event-stream',
      rest: { after, body: 'event: done\ndata: {"ids": [41, 42]}\n\n' },
    })
    const audits = async () => (await auditEvents.page({ kind: 'ea.chat_message', limit: 500 })).events.length
    const before = await audits()
    const body = JSON.stringify({ text: 'Hello again', client_id: randomUUID() })
    const first = await send(app, 'POST', '/chat', body)
    const reader = first.body?.getReader()
    await reader?.read()
    await reader?.cancel()
    const repeat = send(app, 'POST', '/chat', body)
    finish()
    const done = 'event: done\ndata: {"ids":[41,42]}'
    expect(await (await repeat).text()).toContain(done)
    expect(await (await send(app, 'POST', '/chat', body)).text()).toContain(done)
    expect(seen).toHaveLength(1)
    expect(JSON.parse(seen[0]?.body ?? '')).toEqual({ text: 'Hello again' })
    await auditEvents.settled()
    expect(await audits()).toBe(before + 1)
  })

  it('sends a typed message again when the EA turned the first copy away', async () => {
    const body = JSON.stringify({ text: 'Try twice', client_id: randomUUID() })
    replies.set('POST /chat', { status: 503, body: '{"error":{"title":"Busy","detail":"x"}}' })
    expect((await send(app, 'POST', '/chat', body)).status).toBe(503)
    replies.set('POST /chat', { status: 200, body: 'event: done\ndata: {"ids": [9]}\n\n', type: 'text/event-stream' })
    expect(await (await send(app, 'POST', '/chat', body)).text()).toContain('"ids": [9]')
    expect(seen).toHaveLength(2)
  })

  it('stays behind the host guard', async () => {
    const res = await sendRaw('GET', '/ea/health', undefined, { host: 'evil.example.com' })
    expect(res.status).toBe(403)
    expect(seen).toEqual([])
  })
})

describe('EA proxy with the bot down', () => {
  it('reports the bot as not running on the health check', async () => {
    const res = await send(downApp, 'GET', '/health')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const payload = (await res.json()) as { running: boolean; reason: string }
    expect(payload.running).toBe(false)
    expect(payload.reason).toBe(`Nothing answers at ${NONE} (ENOENT)`)
  })

  it('says the EA is not running when its prompt is asked for', async () => {
    const res = await send(downApp, 'GET', '/prompt')
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: { running: boolean } }).data.running).toBe(false)
  })

  it('says the EA is not running when its tool list is asked for', async () => {
    const res = await send(downApp, 'GET', '/tools')
    expect(res.status).toBe(200)
    const { data } = (await res.json()) as { data: { running: boolean; reason: string } }
    expect(data.running).toBe(false)
    expect(data.reason).toMatch(/ENOENT/)
  })

  it('answers 503 with a readable reason for the call endpoints', async () => {
    for (const [method, path, body] of [
      ['GET', '/ice', undefined],
      ['POST', '/offer', OFFER],
      ['PATCH', '/offer', PATCH],
      ['POST', '/chat', '{"text":"Hello"}'],
    ] as const) {
      const res = await send(downApp, method, path, body)
      expect(res.status, `${method} ${path}`).toBe(503)
      expect(res.headers.get('cache-control')).toBe('no-store')
      const payload = (await res.json()) as { error: { title: string; detail: string } }
      expect(payload.error.title).toBe('EA is not running')
      expect(payload.error.detail).toMatch(/ENOENT/)
    }
  })
})

describe('EA proxy with a socket another user could reach', () => {
  const refusedHealth = async () => {
    const payload = (await (await send(app, 'GET', '/health')).json()) as { running: boolean; reason: string }
    const chat = await send(app, 'POST', '/chat', '{"text":"Hello"}')
    expect(chat.status).toBe(503)
    expect(seen).toEqual([])
    return payload
  }

  it('sends nothing to a socket other users can reach, or in a folder they can enter', async () => {
    fs.chmodSync(SOCKET, 0o660)
    try {
      expect(await refusedHealth()).toEqual({
        running: false,
        reason: `Seti sent the EA nothing: Other users can reach the socket ${SOCKET}`,
      })
    } finally {
      fs.chmodSync(SOCKET, 0o600)
    }
    fs.chmodSync(scratch, 0o750)
    try {
      expect((await refusedHealth()).reason).toMatch(
        /^Seti sent the EA nothing: The folder .* must belong to this user/,
      )
    } finally {
      fs.chmodSync(scratch, 0o700)
    }
  })

  it('sends nothing to a socket another user owns', async () => {
    const real = fs.statSync
    const owner = (process.getuid?.() ?? 0) + 1
    const stat = vi.spyOn(fs, 'statSync').mockImplementation((file: fs.PathLike) => {
      const found = real(file)
      if (file === SOCKET) {
        found.uid = owner
      }
      return found
    })
    try {
      expect((await refusedHealth()).reason).toBe(
        `Seti sent the EA nothing: The socket ${SOCKET} belongs to another user`,
      )
    } finally {
      stat.mockRestore()
    }
  })
})
