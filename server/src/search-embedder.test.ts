import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  EA_PROVIDER_KEY_SECRET,
  SEARCH_EMBEDDER_KEY_SECRET,
  searchEmbedderInput,
  type MessageBody,
  type SearchEmbedderSaved,
  type SearchEmbedderStatus,
  type SearchEmbedderTest,
} from '@seti/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { messages, sql, tasks } from './db.js'
import { applyEmbedder } from './ea-index-pass.js'
import { embedPendingNow, indexTask } from './ea-index.js'
import { saveEmbedder } from './search-embedder.js'
import { sealedSecrets, secret } from './secrets.js'
import { auditEvents } from './store/audit.js'
import { eaIndex } from './store/ea-index.js'
import { eaProviderRows } from './store/ea-provider.js'
import { indexSpace } from './store/search-embedder.js'
import { assistant } from './subtask-fixtures.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

const KEY = `embed-key-${randomUUID()}`

interface Received {
  auth: string | undefined
  body: { model?: string; input?: string[]; dimensions?: number }
}

/** An OpenAI-compatible /embeddings endpoint on this machine that records what it is sent. */
function fakeEndpoint() {
  const received: Received[] = []
  const state = { length: 64, status: 200 }
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Received['body']
      received.push({ auth: req.headers.authorization, body })
      res.writeHead(state.status, { 'content-type': 'application/json' })
      if (state.status !== 200) {
        res.end(JSON.stringify({ error: { message: `bad key ${req.headers.authorization ?? ''}` } }))
        return
      }
      const length = body.dimensions ?? state.length
      const data = (body.input ?? []).map((_, index) => ({ index, embedding: new Array<number>(length).fill(0.5) }))
      res.end(JSON.stringify({ data }))
    })
  })
  return { received, server, state }
}

const endpoint = fakeEndpoint()
let base = ''
const api = userApi(createApp(), { prefix: '/api/search' })

const local = (extra: Record<string, unknown> = {}) => ({ kind: 'endpoint', base_url: base, model: 'nomic', ...extra })

beforeAll(async () => {
  await new Promise<void>((resolve) => endpoint.server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${String((endpoint.server.address() as AddressInfo).port)}/v1`
})

afterAll(async () => {
  await new Promise((resolve) => endpoint.server.close(resolve))
})

beforeEach(async () => {
  await sql`DELETE FROM search_embedder`
  await sql`DELETE FROM ea_index_space`
  await sql`DELETE FROM ea_index_sent`
  await sql`DELETE FROM ea_provider`
  await sealedSecrets.remove(SEARCH_EMBEDDER_KEY_SECRET)
  await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET)
  endpoint.received.length = 0
  endpoint.state.length = 64
  endpoint.state.status = 200
  vi.stubEnv('OPENAI_API_KEY', '')
})

async function seedEmbedded(): Promise<void> {
  const id = randomUUID()
  await tasks.insert({ id, title: 'Customer records', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const reply: MessageBody = assistant([
    { type: 'text', text: 'Deleted every record the customer asked us to remove, backups and exports included.' },
  ])
  await messages.insert(id, reply, [])
  await indexTask(id)
}

describe("search's embeddings endpoint", () => {
  it('is refused to the EA on every route and to agents', async () => {
    for (const [method, route] of [
      ['GET', '/embedder'],
      ['PUT', '/embedder'],
      ['DELETE', '/embedder'],
      ['POST', '/embedder/test'],
    ] as const) {
      const body = method === 'PUT' || method === 'POST' ? local() : undefined
      const res = await api.sendRaw(method, route, body, EA_AUTH)
      expect(res.status, `${method} ${route}`).toBe(403)
    }
    const agent = { id: randomUUID(), title: 'Asker', seti_control: 'full' as const }
    const input = searchEmbedderInput.parse(local())
    await expect(asAgent(agent, async () => saveEmbedder(input, async () => Promise.resolve(false)))).rejects.toThrow(
      /Agents cannot/,
    )
    expect(endpoint.received).toEqual([])
  })

  it('saves a local endpoint with no key, and says text stays on this machine', async () => {
    const saved = await api.send<SearchEmbedderSaved>('PUT', '/embedder', local({ dimensions: 256 }))
    expect(saved.status).toBe(200)
    expect(saved.data.status).toMatchObject({ source: 'seti', local: true, model: 'nomic', length: 256 })
    expect(saved.data.status.stored).toMatchObject({ kind: 'endpoint', dimensions: 256, key_set: false })
    expect(endpoint.received[0]).toMatchObject({ auth: undefined, body: { model: 'nomic', dimensions: 256 } })
  })

  it('seals a given key, sends it only as a bearer token, and never returns or audits it', async () => {
    const res = await api.sendRaw('PUT', '/embedder', local({ key: KEY }))
    expect(await res.text()).not.toContain(KEY)
    expect(await secret(SEARCH_EMBEDDER_KEY_SECRET)).toBe(KEY)
    expect(endpoint.received[0]?.auth).toBe(`Bearer ${KEY}`)
    const event = await auditEvents.latest('ea.search_endpoint_changed')
    expect(event?.detail).toMatchObject({ model: 'nomic', length: 64, key_from: 'given' })
    expect(JSON.stringify(event)).not.toContain(KEY)
  })

  it("uses the EA provider's key for the same host, and asks for one elsewhere", async () => {
    const at = new Date().toISOString()
    await eaProviderRows.put(sql, {
      kind: 'endpoint',
      api: 'chat',
      base_url: base,
      model: 'chat',
      effort: 'none',
      updated_at: at,
    })
    await sealedSecrets.put(EA_PROVIDER_KEY_SECRET, KEY)
    const tested = await api.send<SearchEmbedderTest>('POST', '/embedder/test', local())
    expect(tested.data).toMatchObject({ ok: true, message: `nomic at ${new URL(base).host} returned 64 numbers` })
    expect(endpoint.received[0]?.auth).toBe(`Bearer ${KEY}`)
    const remote = await api.send('PUT', '/embedder', { kind: 'openai', model: 'text-embedding-3-small' })
    expect(remote.status).toBe(400)
    expect(remote.error).toBe('Give the key for api.openai.com')
  })

  it('refuses an endpoint that fails, with the key scrubbed, and a model too long to index', async () => {
    endpoint.state.status = 401
    const failed = await api.send('PUT', '/embedder', local({ key: KEY }))
    expect(failed.status).toBe(400)
    expect(failed.error).toMatch(/answered 401/)
    expect(failed.error).not.toContain(KEY)
    endpoint.state.status = 200
    endpoint.state.length = 3072
    const long = await api.send('PUT', '/embedder', local())
    expect(long.error).toMatch(/indexes at most 2000; set Dimensions/)
    expect(await sql`SELECT 1 FROM search_embedder`).toHaveLength(0)
  })

  it('embeds every document again after a change of model, never mixing the two', async () => {
    await api.send('PUT', '/embedder', local())
    await seedEmbedded()
    expect(await embedPendingNow()).toBe(1)
    const old = await indexSpace.get()
    const changed = await api.send<SearchEmbedderSaved>('PUT', '/embedder', local({ model: 'other', dimensions: 128 }))
    expect(changed.data.reembedding).toBe(true)
    expect(await eaIndex.counts()).toEqual({ documents: 1, embedded: 0 })
    expect(await eaIndex.setEmbeddings([{ id: 1, embedding: [1] }], old ?? '')).toBe(false)
    expect(await embedPendingNow()).toBe(1)
    const [row] = await sql<{ n: number }[]>`SELECT cardinality(embedding) AS n FROM ea_doc`
    expect(row?.n).toBe(128)
    const same = await api.send<SearchEmbedderSaved>('PUT', '/embedder', local({ model: 'other', dimensions: 128 }))
    expect(same.data.reembedding).toBe(false)
    expect(same.data.status.sent).toEqual([{ host: new URL(base).host, documents: 3 }])
  })

  it('goes back to no endpoint when removed, keeping no key', async () => {
    await api.send('PUT', '/embedder', local({ key: KEY }))
    const removed = await api.send<SearchEmbedderSaved>('DELETE', '/embedder')
    expect(removed.data.status).toMatchObject({ stored: null, source: 'none', host: null })
    expect(await secret(SEARCH_EMBEDDER_KEY_SECRET)).toBeNull()
    expect((await api.send<SearchEmbedderStatus>('GET', '/embedder')).data.source).toBe('none')
    await applyEmbedder()
  })
})
