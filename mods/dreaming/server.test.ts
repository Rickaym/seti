import type { DreamLog, FrictionLedger, FrictionPattern, ModRouteHandler, ServerModApi } from '@seti/mod-api'
import { describe, expect, it, vi } from 'vitest'
import {
  bytesText,
  cleanedText,
  cleanupLine,
  cloneLine,
  cloneOwner,
  nightLine,
  pendingText,
  runLine,
  signedBytes,
  undoLabel,
} from './format.js'
import { builtText, findWord, patternLine } from './friction-format.js'
import { dreamingServer } from './server.js'

const FREED = { rebuildable: 0, clone: 0, trash: 0 }

const LOG: DreamLog = {
  days: 30,
  nights: [],
  totals: {
    nights: 0,
    dreams: 0,
    skipped: 0,
    cost_usd: 0,
    freed: FREED,
    cost_per_gb: null,
    memory_bytes: 0,
    index_lines: 0,
    loaded_bytes: 0,
    memory_changes: 0,
    unsubscribed: 0,
    clones_removed: 0,
    clones_slimmed: 0,
  },
  notes: { pending: 0, done: [] },
}

const LEDGER: FrictionLedger = { days: 14, built_at: null, building: false, dates: [], fleet: [], agents: [] }

function start() {
  const routes = new Map<string, ModRouteHandler>()
  const dreams = {
    log: vi.fn(async () => Promise.resolve(LOG)),
    friction: vi.fn(async () => Promise.resolve(LEDGER)),
    shown: vi.fn(async () => Promise.resolve(false)),
  }
  const api = {
    dreams,
    route: (method: string, path: string, handler: ModRouteHandler) => {
      routes.set(`${method} ${path}`, handler)
      return () => undefined
    },
  } as unknown as ServerModApi
  dreamingServer.server(api)
  return { routes, dreams }
}

const request = (query: Record<string, string>) => ({
  params: {},
  query,
  body: null,
  caller: { source: 'user' as const, agent: null },
})

const RUN = {
  id: 1,
  task_id: 't',
  title: 'Builder',
  kind: 'nightly' as const,
  state: 'done' as const,
  reason: null,
  started_at: '2026-12-02T01:00:00.000Z',
  ended_at: '2026-12-02T01:00:42.000Z',
  cost_usd: 0.12,
  memory_before: { bytes: 40_960, files: 6, index_lines: 50, loaded_bytes: 4000 },
  memory_after: { bytes: 30_720, files: 5, index_lines: 41, loaded_bytes: 3200 },
  memory_changes: 3,
  filtered: 0,
  freed: { rebuildable: 2 * 1024 ** 3, clone: 0, trash: 0 },
  refused: 1,
  unsubscribed: 0,
  undo: [],
}

describe('the Dreaming server half', () => {
  it('reads the log of the days asked for, and 30 when the days are not a whole number from 1 to 90', async () => {
    const { routes, dreams } = start()
    expect((await routes.get('GET /log')?.(request({ days: '7' })))?.body).toEqual(LOG)
    expect(dreams.log).toHaveBeenLastCalledWith(7)
    await routes.get('GET /log')?.(request({ days: '1000' }))
    expect(dreams.log).toHaveBeenLastCalledWith(30)
    await routes.get('GET /log')?.(request({}))
    expect(dreams.log).toHaveBeenLastCalledWith(30)
  })

  it('reads the friction ledger of the days asked for, and 14 past 30 days', async () => {
    const { routes, dreams } = start()
    expect((await routes.get('GET /friction')?.(request({ days: '7' })))?.body).toEqual(LEDGER)
    expect(dreams.friction).toHaveBeenLastCalledWith(7)
    await routes.get('GET /friction')?.(request({ days: '31' }))
    expect(dreams.friction).toHaveBeenLastCalledWith(14)
  })

  it('says whether the Dreams entry shows, which it does not while Dreaming is off and unused', async () => {
    const { routes, dreams } = start()
    expect((await routes.get('GET /shown')?.(request({})))?.body).toEqual({ shown: false })
    dreams.shown.mockResolvedValueOnce(true)
    expect((await routes.get('GET /shown')?.(request({})))?.body).toEqual({ shown: true })
  })
})

describe('friction in words', () => {
  const pattern: FrictionPattern = {
    kind: 'bad_args',
    tool: 'mcp__seti__send_file',
    fields: { code: 'too_big' },
    label: 'mcp__seti__send_file: arguments fixed on retry (code too_big)',
    count: 3,
    calls: 3,
    seconds: 300,
    days: 2,
    first_at: '2026-12-13T09:00:00.000Z',
    last_at: '2026-12-14T09:00:00.000Z',
    trend: [1, 2],
    case: true,
    others: 4,
    refs: [],
  }

  it('says what a pattern cost, how many others hit it, and what find opens with', () => {
    expect(patternLine(pattern)).toBe('3 times, 3 calls, 5 min, 2 days; 4 other agents')
    expect(patternLine({ ...pattern, calls: 0, seconds: 10, others: 0, count: 1, days: 1 })).toBe('1 time, 1 day')
    expect(findWord(pattern)).toBe('send_file')
    expect(findWord({ ...pattern, tool: null, kind: 'turn_error' })).toBe('turn error')
    expect(builtText({ built_at: null, building: true })).toBe(', building now')
    expect(builtText({ built_at: null, building: false })).toBe(', not built yet')
  })
})

describe('the log in words', () => {
  it('says sizes, changes, a dream and a night in short lines', () => {
    expect(bytesText(2 * 1024 ** 3)).toBe('2 GB')
    expect(signedBytes(-10_240)).toBe('-10 KB')
    expect(runLine(RUN)).toBe('done, 42 s, $0.12, freed 2 GB, memory 40 KB to 30 KB, 1 kept')
    expect(runLine({ ...RUN, state: 'skipped', reason: 'The agent waits on the user.' })).toBe(
      'skipped: The agent waits on the user.',
    )
    const night = {
      night: '2026-12-02',
      state: 'ended' as const,
      runs: [RUN],
      skipped: { nothing_new: 2 },
      cost_usd: 0.12,
      freed: RUN.freed,
      clones: [],
    }
    expect(nightLine(night)).toBe('1 dreamt, 2 skipped, 42 s, $0.12, freed 2 GB')
    expect(undoLabel({ kind: 'trash', id: 3, label: '/w/old.zip', state: 'open' })).toBe('Restore /w/old.zip')
  })

  it('says what Clean notes will do, what it did, and each agent it changed', () => {
    expect(runLine({ ...RUN, refused: 0, filtered: 2 })).toBe(
      'done, 42 s, $0.12, freed 2 GB, memory 40 KB to 30 KB, 2 sensitive lines kept out of memory',
    )
    expect(pendingText(1)).toMatch(/^Dreams wrote into the memory of 1 agent before .* not the value\.$/)
    const row = { task_id: 't', title: 'Builder', at: '2026-12-15T00:00:00.000Z', cleaned: 3, own: 1, undo: [] }
    expect(cleanupLine(row)).toBe('removed 3 sensitive lines dreams wrote, left 1 line the agent or you wrote')
    expect(cleanupLine({ ...row, cleaned: 1, own: 0 })).toBe('removed 1 sensitive line dreams wrote')
    expect(cleanedText({ agents: 2, cleaned: 3, own: 1, left: 1 })).toBe(
      'Checked 2 agents: removed 3 sensitive lines. 1 agent at work waits for the next Clean notes.',
    )
  })

  it("says a night's sweep per agent: clones removed, slimmed and kept, /tmp cleared, caches pruned", () => {
    const line = {
      task_id: 't',
      title: 'Builder',
      removed: 14,
      removed_bytes: 31 * 1024 ** 3,
      slimmed: 6,
      slimmed_bytes: 9 * 1024 ** 3,
      tmp: 0,
      tmp_bytes: 0,
      caches: 0,
      cache_bytes: 0,
      kept: { 'unsaved work': 3 },
    }
    expect(cloneLine(line)).toBe(
      'removed 14 finished clones, 31 GB, not trashed since their work is on the remote; slimmed 6, 9 GB; kept 3: unsaved work',
    )
    expect(cloneLine({ ...line, removed: 0, slimmed: 0, kept: { 'unsaved work': 2, 'in use': 1 } })).toBe(
      'kept 3: 2 unsaved work, 1 in use',
    )
    expect(cloneOwner({ ...line, task_id: null, title: null })).toBe('Folders no agent owns')
    const idle = { ...line, removed: 0, slimmed: 0, kept: {}, tmp: 3, tmp_bytes: 2 * 1024 ** 3, caches: 1 }
    expect(cloneLine({ ...idle, cache_bytes: 512 * 1024 ** 2 })).toBe(
      'cleared 3 items from /tmp, 2 GB; pruned 1 cache, 512 MB',
    )
  })
})
