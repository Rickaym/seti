import {
  DEFAULT_TIERS,
  listedSubtasks,
  prStates,
  TURN_ORIGINS,
  type TaskListEntry,
  type TaskStatus,
  type TurnOrigin,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { failureId, pendingFailures } from './failure-toasts'
import { turnEvents, wantedEvents, type TurnEvent } from './turn-events'

interface Extra {
  muted?: boolean
  created?: string
  running?: number
  origin?: TurnOrigin | null
}

function task(id: string, status: TaskStatus, updated: string, extra: Extra = {}): TaskListEntry {
  return {
    id,
    title: id,
    status,
    updated_at: updated,
    created_at: extra.created ?? '2026-10-01T00:00:00Z',
    pr_urls: [],
    pr_states: prStates({}),
    subtask_counts: { ...listedSubtasks([]).subtask_counts, running: extra.running ?? 0 },
    notifications_muted: extra.muted ?? false,
    turn_origin: extra.origin === undefined ? 'user' : extra.origin,
  } as unknown as TaskListEntry
}

const SINCE = '2026-10-02T12:00:00.000Z'
const LOOKED = Date.parse('2026-10-02T12:01:30Z')
const kinds = (events: readonly TurnEvent[]) => events.map((event) => `${event.task.id}:${event.kind}`)

describe('turnEvents', () => {
  const first = [
    task('worker', 'running', '2026-10-02T12:01:00Z'),
    task('quick', 'idle', '2026-10-02T12:01:00Z'),
    task('crash', 'running', '2026-10-02T12:01:00Z'),
    task('old', 'error', '2026-10-02T11:00:00Z'),
  ]

  it('takes the first list as the baseline', () => {
    expect(turnEvents(null, first, SINCE, LOOKED).events).toEqual([])
  })

  it('reports finished turns and needs-you states once, including a turn that ran between polls', () => {
    const { seen } = turnEvents(null, first, SINCE, LOOKED)
    const second = [
      task('worker', 'idle', '2026-10-02T12:02:00Z'),
      task('quick', 'idle', '2026-10-02T12:02:30Z'),
      task('crash', 'error', '2026-10-02T12:02:00Z'),
      task('old', 'error', '2026-10-02T11:00:00Z'),
      task('new', 'idle', '2026-10-02T12:02:00Z', { created: '2026-10-02T12:01:45Z' }),
      task('restored', 'idle', '2026-10-02T12:00:30Z'),
    ]
    const next = turnEvents(seen, second, SINCE, LOOKED + 5000)
    expect(kinds(next.events)).toEqual(['worker:finished', 'quick:finished', 'crash:needs_you', 'new:finished'])
    expect(turnEvents(next.seen, second, SINCE).events).toEqual([])
  })

  it('leaves out turns that stopped, still run subagents, or changed before the baseline time', () => {
    const before = [task('a', 'running', '2026-10-02T11:00:00Z'), task('b', 'running', '2026-10-02T12:01:00Z')]
    const { seen } = turnEvents(null, [...before, task('c', 'running', '2026-10-02T12:01:00Z')], SINCE, LOOKED)
    const after = [
      task('a', 'idle', '2026-10-02T11:30:00Z'),
      task('b', 'stopped', '2026-10-02T12:03:00Z'),
      task('c', 'idle', '2026-10-02T12:03:00Z', { running: 1 }),
    ]
    expect(turnEvents(seen, after, SINCE, LOOKED).events).toEqual([])
  })

  it('reports a finished turn only when the user started it, and needs you whatever started it', () => {
    const origins = [...TURN_ORIGINS, null]
    const before = origins.map((origin) => task(`r-${String(origin)}`, 'running', '2026-10-02T12:01:00Z', { origin }))
    const { seen } = turnEvents(null, before, SINCE, LOOKED)
    const ended = origins.flatMap((origin) => [
      task(`r-${String(origin)}`, 'idle', '2026-10-02T12:02:00Z', { origin }),
      task(`f-${String(origin)}`, 'error', '2026-10-02T12:02:00Z', { origin, created: '2026-10-02T12:01:45Z' }),
    ])
    const events = kinds(turnEvents(seen, ended, SINCE, LOOKED).events)
    expect(events.filter((event) => event.endsWith(':finished'))).toEqual(['r-user:finished'])
    expect(events.filter((event) => event.endsWith(':needs_you'))).toHaveLength(origins.length)
  })
})

describe('wantedEvents', () => {
  const events: TurnEvent[] = [
    { task: task('shown', 'idle', SINCE), kind: 'finished' },
    { task: task('muted', 'idle', SINCE, { muted: true }), kind: 'finished' },
    { task: task('done', 'idle', SINCE), kind: 'finished' },
    { task: task('failed', 'error', SINCE), kind: 'needs_you' },
  ]

  it('keeps a burst of ten completions silent by default and in Brief mode', () => {
    const burst = Array.from({ length: 10 }, (_, index): TurnEvent => ({
      task: task(String(index), 'idle', SINCE),
      kind: 'finished',
    }))
    const shown = new Set<string>()
    expect(wantedEvents(burst, { settings: DEFAULT_TIERS, shown })).toEqual([])
    expect(wantedEvents(burst, { settings: { ...DEFAULT_TIERS, finished: 'brief' }, shown })).toEqual([])
  })

  it('can silence failures without silencing decisions', () => {
    const waiting: TurnEvent = { task: task('waiting', 'running', SINCE), kind: 'needs_you' }
    expect(
      wantedEvents([...events, waiting], { settings: { ...DEFAULT_TIERS, failures: false }, shown: new Set() }),
    ).toEqual([waiting])
  })

  it('honors opt-in independently of Active and skips agents on screen, muted or reported by the EA', () => {
    const shown = new Set(['shown'])
    const settings = { ...DEFAULT_TIERS, finished: 'notify' as const }
    expect(kinds(wantedEvents(events, { settings, shown }))).toEqual(['done:finished', 'failed:needs_you'])
    expect(kinds(wantedEvents(events, { settings: { ...settings, active: 'brief' }, shown }))).toEqual([
      'done:finished',
      'failed:needs_you',
    ])
    expect(kinds(wantedEvents(events, { settings, shown, eaTasks: new Set(['done']) }))).toEqual(['failed:needs_you'])
  })

  it('skips agents in a workspace this device is not notified about, needs-you included', () => {
    const elsewhere: TurnEvent[] = [
      { task: { ...task('here', 'error', SINCE), workspace_id: 'b' }, kind: 'needs_you' },
      { task: { ...task('there', 'error', SINCE), workspace_id: 'a' }, kind: 'needs_you' },
    ]
    const wanted = { settings: DEFAULT_TIERS, shown: new Set<string>() }
    expect(kinds(wantedEvents(elsewhere, { ...wanted, hears: (id) => id === 'b' }))).toEqual(['here:needs_you'])
    expect(kinds(wantedEvents(elsewhere, wanted))).toEqual(['here:needs_you', 'there:needs_you'])
  })
})

describe('failure toasts of muted agents', () => {
  it('stay quiet', () => {
    const failed = task('muted', 'error', '2026-10-02T12:05:00Z', { muted: true })
    expect(pendingFailures([failed], { since: SINCE, dismissed: new Set(), openId: null })).toEqual([])
    expect(failureId(failed)).toBe('muted@2026-10-02T12:05:00Z')
  })
})
