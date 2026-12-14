import { randomUUID } from 'node:crypto'
import type { ConversationSearchResult, MessageBody } from '@seti/shared'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { searchConversations, type ConversationSearchInput } from './conversation-search.js'
import { messages, sql, tasks } from './db.js'
import { configureIndex, embedPending, indexTask } from './ea-index.js'
import type { Embedder } from './embeddings.js'
import { eaIndex } from './store/ea-index.js'
import { assistant } from './subtask-fixtures.js'
import { userApi } from './test-api.js'
import { fakeEmbedder } from './test-embedder.js'
import { createWorkspace } from './workspaces.js'

const app = createApp()
const { send } = userApi(app)
const vectorAvailable = await eaIndex.enableVector()
const TEAL = '#14b8a6'

const prompt = (text: string): MessageBody => ({ kind: 'prompt', payload: { text } })
const reply = (text: string) => assistant([{ type: 'text', text }])
const update = (body: string): MessageBody =>
  ({
    kind: 'input',
    payload: { kind: 'pr', source: 'pr', subject: 'acme/web#7', title: 'CI', body, url: null, message_id: null },
  }) as MessageBody

async function agent(title: string, workspace?: string): Promise<string> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
    ...(workspace === undefined ? {} : { workspace_id: workspace }),
  })
  return id
}

const say = async (taskId: string, body: MessageBody) => (await messages.insert(taskId, body, [])).id

const find = async (q: string, options: Partial<ConversationSearchInput> = {}) =>
  searchConversations({ q, related: false, reach: null, ...options })

const ids = (result: ConversationSearchResult) => result.hits.map((hit) => hit.message_id)

let first = ''
let second = ''
let elsewhere = ''
const said: Record<string, number> = {}

beforeAll(async () => {
  configureIndex({ vector: false, embedder: null })
  const workspace = await createWorkspace('Search elsewhere')
  first = await agent('Gateway work')
  second = await agent('Billing work')
  elsewhere = await agent('Other workspace work', workspace.id)
  await tasks.setColor(second, TEAL)
  said.scattered = await say(first, prompt('the canary retry broke, so roll it back at the gateway first'))
  said.phrase = await say(
    second,
    reply('We should roll back the canary before lunch, then watch the error rate for an hour.'),
  )
  said.update = await say(first, update('CI says roll back the canary deploy'))
  said.other = await say(elsewhere, prompt('Please roll back the canary in staging'))
  said.unrelated = await say(second, reply('Billing totals look right now.'))
})

describe('search across every agent', () => {
  it('ranks the exact phrase first, then all the words, newest first within each', async () => {
    const found = await find('roll back the canary')
    expect(ids(found)).toEqual([said.other, said.update, said.phrase, said.scattered])
    expect(found.hits.map((hit) => hit.role)).toEqual(['user', 'update', 'agent', 'user'])
    expect(found).toMatchObject({ next: null, related: [], related_mode: 'off', timed_out: false })
  })

  it("carries each hit's agent, colour and workspace, and marks the words in its snippet", async () => {
    const found = await find('canary before')
    expect(found.hits).toHaveLength(1)
    const [hit] = found.hits
    expect(hit).toMatchObject({ task_id: second, task_title: 'Billing work', task_color: TEAL, archived: false })
    expect(hit?.workspace_id).toBe((await tasks.get(second))?.workspace_id)
    const snippet = hit?.snippet ?? ''
    expect(hit?.matches.map(([start, end]) => snippet.slice(start, end))).toEqual(['canary', 'before'])
    const other = (await find('staging')).hits[0]
    expect(other?.workspace_id).toBe((await tasks.get(elsewhere))?.workspace_id)
    expect(other?.workspace_id).not.toBe(hit?.workspace_id)
  })

  it('matches the last word as the start of a longer one, as the user types', async () => {
    expect(ids(await find('roll back the can'))).toEqual(ids(await find('roll back the canary')))
    expect(ids(await find('gatew'))).toEqual([said.scattered])
  })

  it('pages by cursor across both tiers without repeats or gaps', async () => {
    const all = ids(await find('roll back the canary'))
    const seen: number[] = []
    let cursor: string | undefined
    for (let page = 0; page < 5; page += 1) {
      const found = await find('roll back the canary', { cursor, limit: 1 })
      seen.push(...ids(found))
      cursor = found.next ?? undefined
      if (cursor === undefined) {
        break
      }
    }
    expect(seen).toEqual(all)
    const two = await find('roll back the canary', { limit: 2 })
    expect(ids(two)).toEqual(all.slice(0, 2))
    expect(two.next).toMatch(/^e\d+$/u)
  })

  it('leaves archived agents out, whose transcripts leave the index', async () => {
    const gone = await agent('Archived work')
    await say(gone, prompt('archived agents mention zanzibar once'))
    expect((await find('zanzibar')).hits).toHaveLength(1)
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${gone}`
    expect((await find('zanzibar')).hits).toEqual([])
  })

  it('searches only the agents in reach when the caller is below Full', async () => {
    expect(new Set((await find('canary', { reach: [second] })).hits.map((hit) => hit.task_id))).toEqual(
      new Set([second]),
    )
  })

  it('never shows a credential in a snippet', async () => {
    const token = `ghp_${'Zx9Yw8Vu7T'.repeat(4)}`
    await say(first, prompt(`rotate the quokka token ${token} today`))
    const [hit] = (await find('quokka token')).hits
    expect(hit?.snippet).toContain('quokka token')
    expect(hit?.snippet).not.toContain(token)
  })

  it('answers nothing for a query with no words, and refuses a short one', async () => {
    expect((await find('?!')).hits).toEqual([])
    const short = await send('GET', '/search?q=a')
    expect(short.status).toBe(400)
    const bad = await send('GET', '/search?q=canary&cursor=x1')
    expect(bad.status).toBe(400)
  })
})

describe('related hits from the EA index', () => {
  let calls: string[][] = []
  const withIndex = async (embedder: Embedder | null, vector = false) => {
    calls = []
    configureIndex({ vector, embedder })
    for (const id of [first, second, elsewhere]) {
      await indexTask(id)
    }
  }

  beforeEach(async () => {
    await sql`DELETE FROM ea_doc`
    await sql`DELETE FROM ea_index_cursor`
  })

  it('asks no embedding unless related hits are asked for', async () => {
    await withIndex(fakeEmbedder(calls), vectorAvailable)
    const res = await send<ConversationSearchResult>('GET', '/search?q=canary')
    expect(res.data.related_mode).toBe('off')
    expect(calls).toEqual([])
  })

  it('fills in from stemmed words when embeddings are off, without the exact hits again', async () => {
    await withIndex(null)
    const found = await find('rolled backs', { related: true })
    expect(found.hits).toEqual([])
    expect(found.related_mode).toBe('words')
    expect(found.related.map((hit) => hit.message_id)).toContain(said.phrase)
    const both = await find('roll back the canary', { related: true })
    const exact = new Set(ids(both))
    expect(both.related.filter((hit) => exact.has(hit.message_id))).toEqual([])
  })

  it('still answers from words when the index is stale or the embeddings fail', async () => {
    await withIndex(fakeEmbedder(calls), vectorAvailable)
    const stale = await find('gateway retry', { related: true })
    expect(stale.hits.map((hit) => hit.message_id)).toEqual([said.scattered])
    const failing: Embedder = { embed: async () => Promise.reject(new Error('the embeddings API answered 500')) }
    await withIndex(failing, true)
    const failed = await find('totals', { related: true })
    expect(failed.hits.map((hit) => hit.message_id)).toEqual([said.unrelated])
    expect(failed.related_mode).toBe('words')
  })

  it.runIf(vectorAvailable)('adds a message that shares meaning but no word, marked related', async () => {
    const embedder = fakeEmbedder(calls)
    const pii = await agent('Privacy work')
    const masked = await say(pii, reply('We now mask personal fields in every export to the warehouse, every night.'))
    await withIndex(embedder, true)
    await indexTask(pii)
    await embedPending(embedder)
    const found = await find('redaction', { related: true })
    expect(found.hits).toEqual([])
    expect(found.related_mode).toBe('semantic')
    expect(found.related).toContainEqual(
      expect.objectContaining({ task_id: pii, message_id: masked, role: 'agent', matches: [] }),
    )
  })
})
