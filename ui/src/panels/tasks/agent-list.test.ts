import { normalizeAgentColor, type TaskDisplayStatus, type TaskListEntry } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import {
  byState,
  filterAgents,
  groupAgents,
  listedGroups,
  nextUnseen,
  withoutWorkers,
  type AgentRow,
} from './agent-list'

function row(id: string, status: TaskDisplayStatus, extra: Partial<TaskListEntry> = {}): AgentRow {
  const task = {
    id,
    title: `Agent ${id}`,
    repos: [],
    cwd: `/work/${id}`,
    pinned: false,
    color: null,
    unseen: true,
    updated_at: '2026-10-02T12:00:00Z',
    delegated_by: null,
    ...extra,
  } as unknown as TaskListEntry
  return { task, running: 0, status }
}

const ids = (rows: readonly AgentRow[]) => rows.map((r) => r.task.id)

describe('groupAgents', () => {
  it('puts errored, interrupted and asking agents first, newest first, above pinned ones', () => {
    const rows = [
      row('pinned', 'idle', { pinned: true, updated_at: '2026-10-02T13:00:00Z' }),
      row('old-error', 'error', { updated_at: '2026-10-01T09:00:00Z' }),
      row('running', 'running'),
      row('cut-off', 'interrupted', { updated_at: '2026-10-02T11:00:00Z' }),
      row('stopped', 'stopped'),
      row('pinned-error', 'error', { pinned: true, updated_at: '2026-10-02T14:00:00Z' }),
      row('asking', 'asking', { updated_at: '2026-10-02T12:30:00Z' }),
    ]
    const { needsYou, others } = groupAgents(rows)
    expect(ids(needsYou)).toEqual(['pinned-error', 'asking', 'cut-off', 'old-error'])
    expect(ids(others)).toEqual(['pinned', 'running', 'stopped'])
  })

  it('leaves out a needs-you agent the user has opened since its turn ended', () => {
    const { needsYou, others } = groupAgents([row('seen', 'error', { unseen: false }), row('unseen', 'asking')])
    expect(ids(needsYou)).toEqual(['unseen'])
    expect(ids(others)).toEqual(['seen'])
  })
})

describe('filterAgents', () => {
  const rows = [
    row('a', 'error', { title: 'Fix the login redirect' }),
    row('b', 'idle', {
      unseen: false,
      title: 'Voicemail retry',
      repos: [{ id: 'r', slug: 'Octocat/seti', dir: '/w', worktree: false }],
      color: normalizeAgentColor('teal'),
    }),
    row('c', 'interrupted', {
      title: 'Nightly digest',
      pinned: true,
      color: normalizeAgentColor('#1a3'),
      unseen: true,
    }),
  ]

  it('matches every term against the title, repo, folder and status words', () => {
    expect(ids(filterAgents(rows, 'login'))).toEqual(['a'])
    expect(ids(filterAgents(rows, 'SETI retry'))).toEqual(['b'])
    expect(ids(filterAgents(rows, 'needs you'))).toEqual(['a', 'c'])
    expect(ids(filterAgents([row('e', 'error', { unseen: false })], 'needs you'))).toEqual([])
    expect(ids(filterAgents(rows, 'interrupted pinned'))).toEqual(['c'])
    expect(ids(filterAgents(rows, '/work/a'))).toEqual(['a'])
    expect(ids(filterAgents(rows, 'teal'))).toEqual(['b'])
    expect(ids(filterAgents(rows, '#11AA33'))).toEqual(['c'])
    expect(ids(filterAgents(rows, 'unseen'))).toEqual(['a', 'c'])
    expect(ids(filterAgents([...rows, row('d', 'asking')], 'asks you'))).toEqual(['d'])
  })

  it('keeps everything for a blank query and nothing for a miss', () => {
    expect(ids(filterAgents(rows, '  '))).toEqual(['a', 'b', 'c'])
    expect(filterAgents(rows, 'database')).toEqual([])
  })
})

describe('withoutWorkers', () => {
  it('leaves out the workers of a listed agent, which its subagents list holds', () => {
    const rows = [
      row('worker-b', 'running', { delegated_by: 'lead' }),
      row('other', 'idle'),
      row('lead', 'running'),
      row('worker-a', 'idle', { delegated_by: 'lead' }),
    ]
    expect(ids(withoutWorkers(rows, rows))).toEqual(['other', 'lead'])
  })

  it('keeps a worker whose caller is not listed', () => {
    const rows = [row('worker', 'idle', { delegated_by: 'archived' }), row('other', 'idle')]
    expect(ids(withoutWorkers(rows, rows))).toEqual(['worker', 'other'])
  })

  it('keeps both agents when callers point at each other', () => {
    const rows = [row('a', 'idle', { delegated_by: 'b' }), row('b', 'idle', { delegated_by: 'a' })]
    expect(ids(withoutWorkers(rows, rows))).toEqual(['a', 'b'])
  })
})

describe('nextUnseen', () => {
  const agent = (id: string, unseen: boolean, updated_at: string) => ({ id, unseen, updated_at })
  const tasks = [
    agent('seen', false, '2026-10-02T15:00:00Z'),
    agent('older', true, '2026-10-02T10:00:00Z'),
    agent('newer', true, '2026-10-02T12:00:00Z'),
  ]

  it('picks the most recently finished unseen agent', () => {
    expect(nextUnseen(tasks, null)).toBe('newer')
    expect(nextUnseen(tasks, 'seen')).toBe('newer')
  })

  it('skips the agent open now, and finds none when no other one is unseen', () => {
    expect(nextUnseen(tasks, 'newer')).toBe('older')
    expect(nextUnseen([agent('only', true, '2026-10-02T10:00:00Z')], 'only')).toBeNull()
    expect(nextUnseen([], null)).toBeNull()
  })
})

describe('listedGroups', () => {
  const rows = [
    row('lead', 'running', { unseen: false }),
    row('worker', 'idle', { delegated_by: 'lead', unseen: false, title: 'Worker of the lead' }),
    row('asks', 'asking'),
    row('blocked', 'blocked', { unseen: false }),
  ]

  it('holds workers under their caller until a query looks for them', () => {
    expect(ids(listedGroups(rows, '').others)).toEqual(['lead'])
    expect(ids(listedGroups(rows, 'worker').others)).toEqual(['worker'])
  })

  it('keeps a blocked agent in Needs you even once seen', () => {
    expect(ids(listedGroups(rows, '').needsYou).toSorted((a, b) => a.localeCompare(b))).toEqual(['asks', 'blocked'])
  })
})

describe('byState', () => {
  it('splits running agents from those at rest and keeps the server order in each', () => {
    const others = [
      row('pinned', 'idle', { pinned: true }),
      row('run-a', 'running'),
      row('done', 'complete'),
      row('seen-error', 'error', { unseen: false }),
      row('run-b', 'running'),
      row('stopped', 'stopped'),
    ]
    const { running, idle } = byState(others)
    expect(ids(running)).toEqual(['run-a', 'run-b'])
    expect(ids(idle)).toEqual(['pinned', 'done', 'seen-error', 'stopped'])
  })

  it('has empty groups for an empty list', () => {
    expect(byState([])).toEqual({ running: [], idle: [] })
  })
})
