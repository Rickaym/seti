import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {
  EA_PROVIDER_KEY_SECRET,
  eaProviderInput,
  type EaApplied,
  type EaProviderSaved,
  type EaProviderStatus,
} from '@seti/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { credential } from './credentials.js'
import { sql } from './db.js'
import { probeProvider } from './ea-provider-probe.js'
import { saveProvider } from './ea-provider.js'
import { sealedSecrets, secret } from './secrets.js'
import { auditEvents } from './store/audit.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const KEY = `ea-provider-key-${randomUUID()}`
const ENDPOINT = {
  kind: 'endpoint',
  api: 'responses',
  base_url: 'https://llm.example.com/v1/',
  model: 'team-deployment',
  effort: 'low',
  key: KEY,
}

interface Received {
  path: string
  auth: string | undefined
  body: Record<string, unknown>
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ea-sock-'))
const SOCKET = path.join(scratch, 'ea.sock')

/** A stand-in for the EA's provider socket: records what Seti sends and answers as told. */
function fakeEa() {
  const received: Received[] = []
  let answer: { status: number; body: object } = { status: 200, body: { restarting: true } }
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      received.push({
        path: req.url ?? '',
        auth: req.headers.authorization,
        body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
      })
      res.writeHead(answer.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(answer.body))
    })
  })
  return {
    received,
    server,
    answer: (next: { status: number; body: object }) => {
      answer = next
    },
  }
}

/** What the EA answers when it refuses, in the shape its ApiError takes. */
const refusal = (detail: string) => ({
  status: 422,
  body: { error: { title: 'The EA cannot use this provider', detail } },
})

const ea = fakeEa()
let api: ReturnType<typeof userApi>

beforeAll(async () => {
  await new Promise<void>((resolve) => ea.server.listen(SOCKET, resolve))
  fs.chmodSync(SOCKET, 0o600)
  api = userApi(createApp(undefined, undefined, SOCKET), { prefix: '/api/ea' })
})

afterAll(async () => {
  await sql`DELETE FROM ea_provider`
  await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET)
  await new Promise((resolve) => ea.server.close(resolve))
  fs.rmSync(scratch, { recursive: true, force: true })
})

beforeEach(async () => {
  await sql`DELETE FROM ea_provider`
  await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET)
  ea.received.length = 0
  ea.answer({ status: 200, body: { restarting: true } })
})

describe("the EA's provider", () => {
  it('is refused to the EA on every route, read included, and to agents and mods', async () => {
    for (const [method, route] of [
      ['GET', '/provider'],
      ['PUT', '/provider'],
      ['DELETE', '/provider'],
      ['POST', '/provider/test'],
    ] as const) {
      const res = await api.sendRaw(method, route, method === 'GET' || method === 'DELETE' ? undefined : ENDPOINT, {
        ...EA_AUTH,
      })
      expect(res.status, `${method} ${route}`).toBe(403)
      expect(await res.text()).toMatch(/The EA cannot/)
    }
    const agent = { id: randomUUID(), title: 'Asker', seti_control: 'full' as const }
    const input = eaProviderInput.parse(ENDPOINT)
    await expect(asAgent(agent, async () => saveProvider(input, { socket: SOCKET, token: 'token' }))).rejects.toThrow(
      /Agents cannot/,
    )
    const mod = { id: 'weather', grants: [] }
    await expect(asMod(mod, async () => saveProvider(input, { socket: SOCKET, token: 'token' }))).rejects.toThrow(
      /Mods cannot/,
    )
    expect(await secret(EA_PROVIDER_KEY_SECRET)).toBeNull()
    expect(ea.received).toEqual([])
  })

  it('seals the key, never returns or audits it, and hands it to the EA with the EA token', async () => {
    const res = await api.sendRaw('PUT', '/provider', ENDPOINT)
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain(KEY)
    const { data } = JSON.parse(text) as { data: EaProviderSaved }
    expect(data.status).toMatchObject({
      source: 'seti',
      stored: { kind: 'endpoint', base_url: 'https://llm.example.com/v1', model: 'team-deployment', key_set: true },
    })
    expect(data.ea).toEqual({ state: 'restarting', detail: null })
    expect(await secret(EA_PROVIDER_KEY_SECRET)).toBe(KEY)
    const [stored] = await sql<{ sealed: string }[]>`SELECT sealed FROM secret WHERE name = ${EA_PROVIDER_KEY_SECRET}`
    expect(stored?.sealed ?? '').not.toContain(KEY)

    const event = await auditEvents.latest('ea.provider_changed')
    expect(JSON.stringify(event)).not.toContain(KEY)
    expect(event?.detail).toMatchObject({ host: 'llm.example.com', model: 'team-deployment', key_changed: true })

    expect(ea.received).toHaveLength(1)
    expect(ea.received[0]).toMatchObject({
      path: '/provider',
      auth: `Bearer ${credential('local-token-ea') ?? ''}`,
      body: {
        source: 'seti',
        kind: 'endpoint',
        base_url: 'https://llm.example.com/v1',
        host: 'llm.example.com',
        key: KEY,
      },
    })
    const read = await api.sendRaw('GET', '/provider')
    expect(await read.text()).not.toContain(KEY)
  })

  it('keeps the saved key only while the host stays the same', async () => {
    await api.sendRaw('PUT', '/provider', ENDPOINT)
    const same = await api.send<EaProviderSaved>('PUT', '/provider', { ...ENDPOINT, model: 'other', key: '' })
    expect(same.status).toBe(200)
    expect(await secret(EA_PROVIDER_KEY_SECRET)).toBe(KEY)
    expect((await auditEvents.latest('ea.provider_changed'))?.detail).toMatchObject({ key_changed: false })

    const moved = await api.send('PUT', '/provider', {
      ...ENDPOINT,
      base_url: 'https://elsewhere.example.com/v1',
      key: '',
    })
    expect(moved.status).toBe(400)
    expect(moved.error).toMatch(/Give the key for elsewhere.example.com/)
    const openai = await api.send('PUT', '/provider', { ...ENDPOINT, kind: 'openai', key: undefined })
    expect(openai.status).toBe(400)
  })

  it('takes https, or plain http only on this machine', async () => {
    const plain = await api.send('PUT', '/provider', { ...ENDPOINT, base_url: 'http://llm.example.com/v1' })
    expect(plain.status).toBe(400)
    expect(plain.error).toMatch(/Use https/)
    const local = await api.send('PUT', '/provider', { ...ENDPOINT, base_url: 'http://localhost:8080/v1' })
    expect(local.status).toBe(200)
  })

  it('refuses base URLs that URL parsers read differently, and stores what it checked', async () => {
    for (const base_url of ['https://api.openai.com\\@evil.com/v1', 'http://localhost:8080\\@evil.com/v1']) {
      const res = await api.send('PUT', '/provider', { ...ENDPOINT, base_url })
      expect(res.status, base_url).toBe(400)
      expect(res.error).toMatch(/backslashes, spaces and control characters/)
    }
    for (const base_url of [
      'https://llm.example.com/v1 x',
      'https://llm.example.com/v1?',
      'https://llm.example.com/#',
    ]) {
      expect(eaProviderInput.safeParse({ ...ENDPOINT, base_url }).success, base_url).toBe(false)
    }
    expect(eaProviderInput.parse({ ...ENDPOINT, base_url: 'https://LLM.example.com:443/a/../v1//' }).base_url).toBe(
      'https://llm.example.com/v1',
    )
    expect(eaProviderInput.safeParse({ ...ENDPOINT, key: 'two words' }).success).toBe(false)
    expect(ea.received).toEqual([])
  })

  it('goes back to the host file on removal, and the EA is told so', async () => {
    await api.sendRaw('PUT', '/provider', ENDPOINT)
    ea.received.length = 0
    const removed = await api.send<EaProviderSaved>('DELETE', '/provider')
    expect(removed.data.status).toEqual({ stored: null, source: 'host' })
    expect(await secret(EA_PROVIDER_KEY_SECRET)).toBeNull()
    expect(ea.received[0]?.body).toEqual({ source: 'host' })
    expect((await auditEvents.latest('ea.provider_removed'))?.summary).toMatch(/host file/)
  })

  it('reports what the EA said: refused with the key scrubbed, or not running', async () => {
    const audited = (await auditEvents.latest('ea.provider_changed'))?.id
    ea.answer(refusal(`llm.example.com refused ${KEY}`))
    const refused = await api.send<EaProviderSaved>('PUT', '/provider', ENDPOINT)
    expect(refused.data.ea.state).toBe('refused')
    expect(refused.data.ea.detail).toBe('llm.example.com refused [redacted]')
    expect(refused.data.status).toEqual({ stored: null, source: 'host' })
    expect(await secret(EA_PROVIDER_KEY_SECRET)).toBeNull()
    expect((await auditEvents.latest('ea.provider_changed'))?.id).toBe(audited)

    const down = userApi(createApp(undefined, undefined, path.join(scratch, 'none.sock')), { prefix: '/api/ea' })
    const saved = await down.send<EaProviderSaved>('PUT', '/provider', ENDPOINT)
    expect(saved.data.ea).toEqual({ state: 'not_running', detail: null })
    expect(saved.data.status.source).toBe('seti')
  })

  it('sends nothing to a socket other users can reach', async () => {
    fs.chmodSync(SOCKET, 0o660)
    try {
      const saved = await api.send<EaProviderSaved>('PUT', '/provider', ENDPOINT)
      expect(saved.data.ea.state).toBe('refused')
      expect(saved.data.ea.detail).toMatch(/^Seti sent the EA nothing: Other users can reach the socket/)
      expect(saved.data.status.stored).toBeNull()
      expect(ea.received).toEqual([])
    } finally {
      fs.chmodSync(SOCKET, 0o600)
    }
  })

  it('brings the EA back to what Seti holds when a save fails after the EA took it', async () => {
    const sealing = vi.spyOn(sealedSecrets, 'put').mockRejectedValueOnce(new Error('disk full'))
    try {
      const res = await api.sendRaw('PUT', '/provider', ENDPOINT)
      expect(res.status).toBe(500)
    } finally {
      sealing.mockRestore()
    }
    expect(ea.received.map((sent) => sent.body.source)).toEqual(['seti', 'host'])
    expect(await secret(EA_PROVIDER_KEY_SECRET)).toBeNull()
  })

  it('sends the EA nothing without the EA token', async () => {
    const input = eaProviderInput.parse(ENDPOINT)
    const saved = await saveProvider(input, { socket: SOCKET, token: null })
    expect(saved.ea.state).toBe('refused')
    expect(saved.ea.detail).toMatch(/no EA token/)
    expect(saved.status.stored).toBeNull()
    expect(ea.received).toEqual([])
  })

  it('reports a host file problem the EA found on removal, which it still applies', async () => {
    await api.sendRaw('PUT', '/provider', ENDPOINT)
    ea.answer({ status: 200, body: { restarting: true, problem: 'EA_LLM_API is bad' } })
    const removed = await api.send<EaProviderSaved>('DELETE', '/provider')
    expect(removed.data.ea).toEqual({ state: 'restarting', detail: 'EA_LLM_API is bad' })
    expect(await secret(EA_PROVIDER_KEY_SECRET)).toBeNull()
  })

  it('is sent to the EA when the EA asks on start, and only the EA may ask', async () => {
    await api.sendRaw('PUT', '/provider', ENDPOINT)
    ea.received.length = 0
    ea.answer({ status: 200, body: { restarting: false } })
    expect((await api.sendRaw('POST', '/provider/sync', {}, USER_AUTH)).status).toBe(403)
    const synced = await api.send<EaApplied>('POST', '/provider/sync', {}, EA_AUTH)
    expect(synced.data).toEqual({ state: 'unchanged', detail: null })
    expect(synced.data).not.toHaveProperty('key')
    expect(ea.received[0]?.body).toMatchObject({ source: 'seti', key: KEY })
  })

  it('reads as the host file until one is saved', async () => {
    const status = await api.send<EaProviderStatus>('GET', '/provider')
    expect(status.data).toEqual({ stored: null, source: 'host' })
  })
})

describe('testing a provider', () => {
  const provider = {
    kind: 'endpoint',
    api: 'chat',
    base_url: 'https://llm.example.com/v1',
    model: 'm',
    effort: 'none',
  } as const

  it('sends one short request with the key and the effort', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = []
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      await Promise.resolve()
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const answer = await probeProvider(provider, KEY, fetcher)
    expect(answer).toEqual({ ok: true, message: 'm answered at llm.example.com' })
    expect(calls[0]?.url).toBe('https://llm.example.com/v1/chat/completions')
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    expect(JSON.parse(calls[0]?.init?.body as string)).toMatchObject({ model: 'm', reasoning_effort: 'none' })
  })

  it("reports the provider's error with the key scrubbed", async () => {
    const said = JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } })
    const fetcher = (async () => {
      await Promise.resolve()
      return new Response(said, { status: 401 })
    }) as typeof fetch
    const answer = await probeProvider({ ...provider, api: 'responses' }, KEY, fetcher)
    expect(answer.ok).toBe(false)
    expect(answer.message).toMatch(/^llm.example.com answered 401: Incorrect API key provided/)
    expect(answer.message).not.toContain(KEY)
  })

  it('refuses to test a new host with the saved key', async () => {
    await api.sendRaw('PUT', '/provider', ENDPOINT)
    const res = await api.send('POST', '/provider/test', {
      ...ENDPOINT,
      base_url: 'https://other.example.com',
      key: '',
    })
    expect(res.status).toBe(400)
  })
})
