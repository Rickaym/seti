import { randomUUID } from 'node:crypto'
import type { ConversationSearchResult } from '@seti/shared'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { messages, sql, tasks } from './db.js'
import { SEARCHES_RUNNING } from './search-gate.js'
import { SEARCH_BUDGET_MS } from './store/conversation-search.js'
import { USER_AUTH } from './test-auth.js'

const app = createApp()
const NEEDLE = 'quandong'

const search = async (q: string, init: { signal?: AbortSignal; site?: string } = {}) =>
  app.request(`/api/search?${new URLSearchParams({ q }).toString()}`, {
    headers: { host: 'localhost', ...USER_AUTH, ...(init.site === undefined ? {} : { 'sec-fetch-site': init.site }) },
    ...(init.signal === undefined ? {} : { signal: init.signal }),
  })

/** Backends of this test's database waiting on a lock: searches stuck behind the held table. */
async function waitingSearches(): Promise<number> {
  const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`
  return row?.n ?? 0
}

async function until(check: () => Promise<boolean>, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return check()
}

let release: (() => Promise<void>) | null = null

/** Holds message_search so every search blocks on its first query until released. */
async function holdIndex(): Promise<void> {
  const locker = await sql.reserve()
  await locker`BEGIN`
  await locker`LOCK TABLE message_search IN ACCESS EXCLUSIVE MODE`
  release = async () => {
    await locker`COMMIT`
    locker.release()
    release = null
  }
}

beforeAll(async () => {
  const id = randomUUID()
  await tasks.insert({ id, title: 'Gate', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await messages.insert(id, { kind: 'prompt', payload: { text: `the ${NEEDLE} batch is ready` } }, [])
})

afterEach(async () => {
  await release?.()
})

describe('how much of the database search may hold', () => {
  it('never runs more than its cap at once, and newer searches take the place of waiting ones', async () => {
    await holdIndex()
    const sent = Array.from({ length: 8 }, async () => search(NEEDLE))
    expect(await until(async () => (await waitingSearches()) === SEARCHES_RUNNING)).toBe(true)
    const started = Date.now()
    while (Date.now() - started < 400) {
      expect(await waitingSearches()).toBeLessThanOrEqual(SEARCHES_RUNNING)
    }
    await release?.()
    const statuses = await Promise.all(sent.map(async (res) => (await res).status))
    expect(statuses.filter((status) => status === 429)).toHaveLength(4)
    expect(statuses.filter((status) => status === 200)).toHaveLength(4)
  })

  it('cancels its query when the caller goes away, freeing the connection', async () => {
    await holdIndex()
    const caller = new AbortController()
    const sent = search(NEEDLE, { signal: caller.signal })
    expect(await until(async () => (await waitingSearches()) === 1)).toBe(true)
    caller.abort()
    expect(await until(async () => (await waitingSearches()) === 0, 1000)).toBe(true)
    await sent.catch(() => undefined)
  })

  it('stops at its budget across both tiers, answering timed out', async () => {
    await holdIndex()
    const started = Date.now()
    const res = await search(`${NEEDLE} batch ready`)
    const took = Date.now() - started
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: ConversationSearchResult }).data.timed_out).toBe(true)
    expect(took).toBeGreaterThanOrEqual(SEARCH_BUDGET_MS - 100)
    expect(took).toBeLessThan(SEARCH_BUDGET_MS + 1500)
    expect(await waitingSearches()).toBe(0)
  })
})

describe('who may ask', () => {
  it('refuses a cross-site or same-site page before any query runs', async () => {
    await holdIndex()
    for (const site of ['cross-site', 'same-site', 'none']) {
      const res = await search(NEEDLE, { site })
      expect(res.status).toBe(403)
    }
    expect(await waitingSearches()).toBe(0)
  })

  it("answers Seti's own page and a client that sends its own credential", async () => {
    for (const site of ['same-origin', undefined]) {
      const res = await search(NEEDLE, site === undefined ? {} : { site })
      expect(res.status).toBe(200)
      expect(((await res.json()) as { data: ConversationSearchResult }).data.hits).toHaveLength(1)
    }
  })

  it('refuses a query with a null character instead of failing on it', async () => {
    expect((await search(`${NEEDLE}\0x`)).status).toBe(400)
  })
})
