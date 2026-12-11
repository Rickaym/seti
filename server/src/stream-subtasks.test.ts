import type { SubtaskBrief } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { SentSubtasks } from './stream-subtasks.js'

const brief = (id: string, extra: Partial<SubtaskBrief> = {}): SubtaskBrief => ({
  tool_use_id: id,
  tool_use_ids: [id],
  parent_tool_use_id: null,
  message_id: 1,
  sdk_task_id: null,
  description: id,
  subagent_type: null,
  background: false,
  status: 'completed',
  progress: null,
  usage: null,
  started_at: '2026-12-01T10:00:00.000Z',
  ended_at: null,
  summary: null,
  pr_urls: [],
  ...extra,
})

describe('SentSubtasks', () => {
  it('after the whole list, sends only the subtasks that changed or went', () => {
    const sent = new SentSubtasks()
    const many = Array.from({ length: 2000 }, (_, i) => brief(`s${String(i)}`))
    sent.sendAll(many)
    const running = brief('s5', { status: 'running' })
    const added = brief('new')
    const next = [...many.slice(1).map((s) => (s.tool_use_id === 's5' ? running : { ...s })), added]
    expect(sent.changes(next)).toEqual({ changed: [running, added], removed: ['s0'] })
    expect(sent.changes(next)).toBeNull()
  })

  it('sends a change of any field, such as a linked PR', () => {
    const sent = new SentSubtasks()
    sent.sendAll([brief('a')])
    const linked = brief('a', { pr_urls: ['https://github.com/o/r/pull/1'] })
    expect(sent.changes([linked])?.changed).toEqual([linked])
  })
})
