import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  EA_PROVIDER_KEY_SECRET,
  eaProviderInput,
  type EaApplied,
  type EaProviderSaved,
  type EaProviderStatus,
} from '@seti/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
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

/** A stand-in for the EA's own server: records what Seti sends and answers as told. */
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
    url: () => `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
  }
}

const ea = fakeEa()
let api: ReturnType<typeof userApi>

beforeAll(async () => {
  await new Promise<void>((resolve) => ea.server.listen(0, '127.0.0.1', resolve))
  api = userApi(createApp(undefined, ea.url()), { prefix: '/api/ea' })
})

afterAll(async () => {
  await sql`DELETE FROM ea_provider`
  await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET)
  await new Promise((resolve) => ea.server.close(resolve))
})

beforeEach(async () => {
  await sql`DELETE FROM ea_provider`
  await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET)
  ea.received.length = 0
  ea.answer({ status: 200, body: { restarting: true } })
})

describe("the EA's provider", () => {
  it('is refused to the EA on every route, read included, and to agents and mods', async () => {
    for (const [method, path] of [
      ['GET', '/provider'],
      ['PUT', '/provider'],
      ['DELETE', '/provider'],
      ['POST', '/provider/test'],
    ] as const) {
      const res = await api.sendRaw(method, path, method === 'GET' || method === 'DELETE' ? undefined : ENDPOINT, {
        ...EA_AUTH,
      })
      expect(res.status, `${method} ${path}`).toBe(403)
      expect(await res.text()).toMatch(/The EA cannot/)
    }
    const agent = { id: randomUUID(), title: 'Asker', seti_control: 'full' as const }
    const input = eaProviderInput.parse(ENDPOINT)
    await expect(asAgent(agent, async () => saveProvider(input, { url: ea.url(), token: null }))).rejects.toThrow(
      /Agents cannot/,
    )
    const mod = { id: 'weather', grants: [] }
    await expect(asMod(mod, async () => saveProvider(input, { url: ea.url(), token: null }))).rejects.toThrow(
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
      body: { source: 'seti', kind: 'endpoint', base_url: 'https://llm.example.com/v1', key: KEY },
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
    ea.answer({ status: 422, body: { title: 'Provider refused', detail: `llm.example.com refused ${KEY}` } })
    const refused = await api.send<EaProviderSaved>('PUT', '/provider', ENDPOINT)
    expect(refused.data.ea.state).toBe('refused')
    expect(refused.data.ea.detail).toContain('llm.example.com refused')
    expect(refused.data.ea.detail).not.toContain(KEY)

    const down = userApi(createApp(undefined, 'http://127.0.0.1:1'), { prefix: '/api/ea' })
    const saved = await down.send<EaProviderSaved>('PUT', '/provider', ENDPOINT)
    expect(saved.data.ea).toEqual({ state: 'not_running', detail: null })

    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- an EA off this machine, which Seti refuses
    const remote = userApi(createApp(undefined, 'http://10.0.0.5:3007'), { prefix: '/api/ea' })
    const kept = await remote.send<EaProviderSaved>('PUT', '/provider', ENDPOINT)
    expect(kept.data.ea).toEqual({ state: 'refused', detail: 'Seti sends the provider only to an EA on this machine' })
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
    const refusal = JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } })
    const fetcher = (async () => {
      await Promise.resolve()
      return new Response(refusal, { status: 401 })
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
