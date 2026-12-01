import {
  listedSubtasks,
  NO_REQUESTS,
  prStates,
  type PendingRequests,
  type TaskListEntry,
  type TaskStatus,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { attentionScope, scopedNeedsYou, scopedRequests } from '@/lib/workspace-scope'

const agent = (id: string, workspace_id: string, status: TaskStatus = 'idle') =>
  ({
    id,
    workspace_id,
    status,
    updated_at: '2026-10-01T00:00:00Z',
    unseen: true,
    pr_urls: [],
    pr_states: prStates({}),
    ...listedSubtasks([]),
  }) as unknown as TaskListEntry

const tasks = [agent('a', 'main', 'error'), agent('b', 'side', 'error'), agent('c', 'main')]
const openMain = (workspace: string | null) => workspace === null || workspace === 'main'

describe('attentionScope', () => {
  it('hears agents in the open workspace, what belongs to none, and agents the list does not know', () => {
    const scope = attentionScope(tasks, openMain)
    expect(scope.hearsTask('a')).toBe(true)
    expect(scope.hearsTask('b')).toBe(false)
    expect(scope.hearsTask(null)).toBe(true)
    expect(scope.hearsTask('gone')).toBe(true)
    expect(scope.hears(null)).toBe(true)
    expect(scope.hears('side')).toBe(false)
  })

  it('keeps Needs you to the open workspace', () => {
    expect(scopedNeedsYou(tasks, attentionScope(tasks, openMain)).map((task) => task.id)).toEqual(['a'])
    expect(
      scopedNeedsYou(
        tasks,
        attentionScope(tasks, () => true),
      ).map((task) => task.id),
    ).toEqual(['a', 'b'])
  })

  it('keeps every kind of request to the open workspace', () => {
    const held = (task_id: string) => ({ task_id }) as never
    const pending: PendingRequests = {
      ...NO_REQUESTS,
      questions: [held('a'), held('b')],
      access: [held('b')],
      permissions: [held('c'), held('b')],
    }
    const scoped = scopedRequests(pending, attentionScope(tasks, openMain))
    expect(scoped.questions).toHaveLength(1)
    expect(scoped.access).toHaveLength(0)
    expect(scoped.permissions).toHaveLength(1)
  })
})
