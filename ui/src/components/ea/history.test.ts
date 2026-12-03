import type { EaHistoryEntry, EaHistoryPage } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { EaHistoryStore, FRESH_MS, keepUnchanged, SETTLE_MS } from './history-store'

const AT = '2026-09-27T12:00:00.000Z'

const say = (id: number, content: string): EaHistoryEntry => ({
  id,
  kind: 'message',
  message: { role: 'user', content },
  through_id: null,
  created_at: AT,
})

const BEFORE: EaHistoryEntry[] = [say(1, 'Earlier question?')]
const AFTER: EaHistoryEntry[] = [...BEFORE, say(2, 'Live question?')]

function historyStore(pages: EaHistoryPage[]) {
  const tasks: (() => void)[] = []
  const clock = { at: 0 }
  let cleared = 0
  let loads = 0
  const store = new EaHistoryStore({
    load: async () => {
      const page = pages[Math.min(loads, pages.length - 1)] ?? { entries: [], has_older: false }
      loads += 1
      return Promise.resolve(page)
    },
    clear: async () => {
      cleared += 1
      return Promise.resolve()
    },
    later: (task, ms) => {
      expect(ms).toBe(SETTLE_MS)
      tasks.push(task)
    },
    now: () => clock.at,
  })
  return { store, tasks, clock, cleared: () => cleared, loads: () => loads }
}

const settle = async () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

describe('EaHistoryStore', () => {
  it('loads again once the bot has had time to store the end of a call', async () => {
    const { store, tasks } = historyStore([
      { entries: BEFORE, has_older: false },
      { entries: AFTER, has_older: true },
    ])
    await store.refresh()
    expect(store.getSnapshot()).toMatchObject({ entries: BEFORE, loading: false })

    store.callEnded()
    expect(store.getSnapshot().entries).toEqual(BEFORE)
    tasks.shift()?.()
    await settle()
    expect(store.getSnapshot()).toMatchObject({ entries: AFTER, hasOlder: true })
  })

  it('keeps the reason when a load fails', async () => {
    const store = new EaHistoryStore({
      load: async () => Promise.reject(new Error('Seti is down')),
      clear: async () => Promise.resolve(),
      later: () => undefined,
      now: () => 0,
    })
    await store.refresh()
    expect(store.getSnapshot()).toMatchObject({ entries: [], loaded: false, loading: false, error: 'Seti is down' })
  })

  it('sends one request for the callers that ask before it goes out', async () => {
    const { store, loads } = historyStore([{ entries: BEFORE, has_older: false }])
    await Promise.all([store.refresh(), store.refresh(), store.revalidate()])
    expect(loads()).toBe(1)
    expect(store.getSnapshot()).toMatchObject({ entries: BEFORE, loaded: true })
  })

  it('loads again for a refresh asked while a request is out, but a revalidate joins it', async () => {
    const { store, loads } = historyStore([
      { entries: BEFORE, has_older: false },
      { entries: AFTER, has_older: false },
    ])
    const first = store.refresh()
    await Promise.resolve()
    await Promise.all([first, store.revalidate()])
    expect(loads()).toBe(1)
    const out = store.refresh()
    await Promise.resolve()
    await Promise.all([out, store.refresh()])
    expect(loads()).toBe(3)
    expect(store.getSnapshot().entries).toEqual(AFTER)
  })

  it('takes a page that just arrived as current when the chat opens', async () => {
    const { store, clock, loads } = historyStore([{ entries: BEFORE, has_older: false }])
    await store.refresh()
    clock.at = FRESH_MS - 1
    await store.revalidate()
    expect(loads()).toBe(1)
    clock.at = FRESH_MS
    await store.revalidate()
    expect(loads()).toBe(2)
  })

  it('keeps the entries a reload did not change as the objects shown before', async () => {
    const { store } = historyStore([
      { entries: BEFORE, has_older: false },
      { entries: [say(1, 'Earlier question?'), say(2, 'Live question?')], has_older: false },
    ])
    await store.refresh()
    const shown = store.getSnapshot().entries
    await store.refresh()
    const [kept, added] = store.getSnapshot().entries
    expect(kept).toBe(shown[0])
    expect(added).toEqual(say(2, 'Live question?'))
  })

  it('forgets the conversation and drops a page that was loading before it', async () => {
    const { store, cleared } = historyStore([{ entries: AFTER, has_older: false }])
    const loading = store.refresh()
    await store.clear()
    await loading
    expect(cleared()).toBe(1)
    expect(store.getSnapshot()).toMatchObject({ entries: [], loaded: true, epoch: 1 })
  })
})

describe('keepUnchanged', () => {
  it('returns the shown list itself when nothing changed, and new objects for changed entries', () => {
    const shown = [say(1, 'a'), say(2, 'b')]
    expect(keepUnchanged(shown, [say(1, 'a'), say(2, 'b')])).toBe(shown)
    const next = keepUnchanged(shown, [say(2, 'b'), say(3, 'c')])
    expect(next[0]).toBe(shown[1])
    const edited = keepUnchanged(shown, [say(1, 'a'), say(2, 'b2')])
    expect(edited[0]).toBe(shown[0])
    expect(edited[1]).not.toBe(shown[1])
  })
})
