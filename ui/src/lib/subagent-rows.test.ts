import type { SubtaskBrief, TaskListEntry } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { subagentMarks, subagentRows, type SubagentRow } from '@/lib/subagent-rows'

const brief = (id: string, extra: Partial<SubtaskBrief> = {}) =>
  ({
    tool_use_id: id,
    parent_tool_use_id: null,
    description: id,
    status: 'completed',
    started_at: '2026-09-27T10:00:00.000Z',
    ...extra,
  }) as SubtaskBrief

const worker = (id: string, extra: Partial<TaskListEntry> = {}) =>
  ({
    id,
    title: id,
    status: 'idle',
    asking: false,
    blocked: null,
    pr_urls: [],
    pr_states: {},
    subtask_counts: { running: 0, completed: 0, failed: 0, stopped: 0, unknown: 0 },
    created_at: '2026-09-27T10:01:00.000Z',
    ...extra,
  }) as TaskListEntry

const names = (rows: readonly SubagentRow[]) =>
  rows.map((row) => (row.kind === 'worker' ? row.worker.id : row.subtask.tool_use_id))

describe('subagentRows', () => {
  it('lists workers among subagents, live ones first, then in start order', () => {
    const rows = subagentRows(
      [
        brief('early'),
        brief('nested', { parent_tool_use_id: 'early', started_at: '2026-09-27T10:05:00.000Z' }),
        brief('late', { started_at: '2026-09-27T10:02:00.000Z' }),
      ],
      [worker('waiting', { blocked: 'Allow Bash', created_at: '2026-09-27T10:03:00.000Z' }), worker('idle')],
    )
    expect(names(rows)).toEqual(['waiting', 'early', 'nested', 'idle', 'late'])
    expect(subagentMarks(rows)).toEqual(['blocked', 'completed', 'completed', 'completed', 'completed'])
  })

  it('marks a worker by its status: a failed turn fails, a cut-off one stops', () => {
    const rows = subagentRows([], [worker('err', { status: 'error' }), worker('cut', { status: 'interrupted' })])
    expect(subagentMarks(rows)).toEqual(['failed', 'stopped'])
  })

  it('holds only workers for a runtime without subagents of its own', () => {
    expect(names(subagentRows([], [worker('w')]))).toEqual(['w'])
  })
})
