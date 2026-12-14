import { beforeAll, describe, expect, it } from 'vitest'
import { searchConversations } from './conversation-search.js'
import { sql, tasks } from './db.js'
import { conversationQuery, conversationSearch, queryTokens, type Tier } from './store/conversation-search.js'

const AGENTS = 200
const ROWS = 200_000
const GIN_INDEXES = [
  'message_search_trgm',
  'message_search_words',
  'message_search_talk_trgm',
  'message_search_talk_words',
]

/** Plans for the first tier of a query, as a search's first page runs it. */
async function plans(q: string): Promise<string[]> {
  const query = conversationQuery(await queryTokens(q))
  if (query === null) {
    return []
  }
  const tiers: Omit<Tier, 'before' | 'limit' | 'reach'>[] = [{ match: query.phrase ?? query.all, without: null }]
  if (query.phrase !== null) {
    tiers.push({ match: query.all, without: query.phrase })
  }
  return Promise.all(
    tiers.map(async (tier) => conversationSearch.plan({ ...tier, before: null, limit: 31, reach: null })),
  )
}

beforeAll(async () => {
  for (let n = 0; n < AGENTS; n += 1) {
    await tasks.insert({
      id: `scale-${String(n)}`,
      title: `Scale ${String(n)}`,
      repo_id: null,
      cwd: '/tmp',
      worktree: false,
      pr_urls: [],
    })
  }
  const definitions = await sql<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes
    WHERE indexname = ANY(${GIN_INDEXES})`
  await sql.unsafe(`DROP INDEX ${GIN_INDEXES.join(', ')}`)
  await sql`INSERT INTO task_message (task_id, kind, payload, created_at)
    SELECT 'scale-' || (g % ${AGENTS}::int), 'prompt', json_build_object('text', concat_ws(' ', 'step', g,
      md5(g::text), CASE WHEN g % 2 = 0 THEN 'the build passed' ELSE 'the tests ran' END,
      CASE WHEN g % 50000 = 7 THEN 'roll back the canary' END,
      CASE WHEN g % 50000 = 9 THEN 'the canary should roll back' END))::text, '2026-01-01T00:00:00Z'
    FROM generate_series(1, ${ROWS}::int) AS g`
  for (const { indexdef } of definitions) {
    await sql.unsafe(indexdef)
  }
  await sql`ANALYZE message_search`
  await sql`ANALYZE task`
}, 300_000)

describe('search across agents on a 200k-row history', () => {
  it('finds rare words through the conversation index, phrase first', async () => {
    for (const plan of await plans('roll back the canary')) {
      expect(plan).toContain('message_search_talk_words')
      expect(plan).not.toMatch(/Seq Scan on message_search/u)
    }
    const found = await searchConversations({ q: 'roll back the canary', related: false, reach: null })
    expect(found.hits.map((hit) => hit.snippet.includes('roll back the canary'))).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ])
    expect(new Set(found.hits.map((hit) => hit.task_id)).size).toBeGreaterThan(1)
  })

  it('pages a word in every other message newest first without reading the whole history', async () => {
    for (const plan of await plans('build')) {
      expect(plan).not.toMatch(/Seq Scan on message_search/u)
    }
    const first = await searchConversations({ q: 'build', related: false, reach: null })
    expect(first).toMatchObject({ timed_out: false })
    expect(first.hits).toHaveLength(30)
    const second = await searchConversations({
      q: 'build',
      related: false,
      reach: null,
      cursor: first.next ?? undefined,
    })
    expect(second.hits).toHaveLength(30)
    expect(Math.max(...second.hits.map((hit) => hit.message_id))).toBeLessThan(
      Math.min(...first.hits.map((hit) => hit.message_id)),
    )
  })

  it('answers a word no message holds without walking the whole history', async () => {
    const started = performance.now()
    expect(await searchConversations({ q: 'zzqqnothere', related: false, reach: null })).toMatchObject({
      hits: [],
      timed_out: false,
    })
    expect(performance.now() - started).toBeLessThan(1500)
  })

  it('answers a two-word query of common words within its time limit', async () => {
    const found = await searchConversations({ q: 'the build', related: false, reach: null })
    expect(found.timed_out).toBe(false)
    expect(found.hits).toHaveLength(30)
  })
})
