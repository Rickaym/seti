import type { AgentTodo, PrCheck, PullRequest } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { liveLine, prMeta, rowReason, stepCount } from './row-meta'

const URL = 'https://github.com/acme/shop/pull/486'

const check = (state: PrCheck['state']): PrCheck => ({ name: state, state, detail: state, url: null })

function open(over: Partial<PullRequest>): PullRequest {
  return { ci: 'success', mergeable: 'mergeable', checks: [], ...over } as unknown as PullRequest
}

const todo = (status: AgentTodo['status'], content: string, active_form: string | null = null): AgentTodo => ({
  id: content,
  content,
  status,
  active_form,
})

describe('prMeta', () => {
  it('names a merged or closed PR by its last polled state', () => {
    expect(prMeta(URL, 'merged', undefined)).toEqual({
      number: '486',
      state: 'merged',
      failing: false,
      label: 'PR 486 merged',
    })
    expect(prMeta(URL, 'closed', undefined)?.state).toBe('closed')
  })

  it('marks only a failed CI run as a failure, counting the failed checks', () => {
    const failed = prMeta(URL, 'open', open({ ci: 'failure', checks: [check('failure'), check('success')] }))
    expect(failed).toMatchObject({ state: '1 failing', failing: true, label: 'PR 486, 1 check fails' })
    expect(prMeta(URL, 'open', open({ ci: 'success' }))).toMatchObject({ state: 'passing', failing: false })
    expect(prMeta(URL, 'open', open({ ci: 'pending' }))).toMatchObject({ state: 'pending', failing: false })
    expect(prMeta(URL, 'open', open({ ci: null, mergeable: 'conflicting' }))).toMatchObject({
      state: 'conflicts',
      failing: false,
    })
  })

  it('shows the number alone while the status has not arrived, and nothing for a URL without one', () => {
    expect(prMeta(URL, undefined, undefined)).toMatchObject({ number: '486', state: '' })
    expect(prMeta('https://example.com/acme', undefined, undefined)).toBeNull()
  })
})

describe('stepCount', () => {
  it('counts done steps while some remain', () => {
    const todos = [todo('completed', 'Read'), todo('in_progress', 'Write'), todo('pending', 'Test')]
    expect(stepCount({ todos })).toEqual({ text: '1/3', label: '1 of 3 steps done' })
    expect(stepCount({ todos: [todo('completed', 'Read')] })).toBeNull()
    expect(stepCount({ todos: [] })).toBeNull()
  })
})

describe('liveLine', () => {
  const task = { blocked: null, last_error: null, status_line: null, todos: [] }

  it('prefers the line the agent set, then the todo in progress', () => {
    expect(liveLine({ ...task, status_line: 'Waiting on CI' }, 'running')).toBe('Waiting on CI')
    const todos = [todo('completed', 'Read'), todo('in_progress', 'Draft the guide', 'Drafting the guide')]
    expect(liveLine({ ...task, todos }, 'running')).toBe('Drafting the guide')
    expect(liveLine(task, 'running')).toBeNull()
  })
})

describe('rowReason', () => {
  const quiet = { blocked: null, last_error: null, status_line: null, limit_wait: null }

  it('gives a waiting agent its continue time on any row, and other resting rows nothing', () => {
    const wait = {
      kind: 'plan' as const,
      resets_at: '2026-12-11T13:00:00.000Z',
      continues_at: '2026-12-11T13:01:00.000Z',
      reason: 'limit',
      continues: 0,
    }
    expect(rowReason({ ...quiet, limit_wait: wait }, 'waiting', 'list')).toMatch(/^Waiting for limit, continues at /)
    expect(rowReason({ ...quiet, limit_wait: { ...wait, resets_at: null } }, 'waiting', 'list')).toBe(
      'Waiting for limit, continues when the limit allows',
    )
    expect(rowReason(quiet, 'idle', 'list')).toBeNull()
    expect(rowReason({ ...quiet, blocked: 'Asks to use Bash' }, 'blocked', 'needsYou')).toBe('Asks to use Bash')
  })

  it('gives an agent waiting for disk space the free space and the floor', () => {
    const disk = {
      resource: 'disk' as const,
      since: '2026-12-11T13:00:00.000Z',
      free_bytes: 8 * 1024 ** 3,
      floor_bytes: 25 * 1024 ** 3,
      messages: 1,
    }
    expect(rowReason({ ...quiet, disk_wait: disk }, 'waiting', 'list')).toBe(
      'Waits for disk space: 8.0 GB free, floor 25 GB',
    )
  })

  it('gives an agent waiting for memory the available memory and what a turn needs', () => {
    const memory = {
      resource: 'memory' as const,
      since: '2026-12-11T13:00:00.000Z',
      free_bytes: 1.2 * 1024 ** 3,
      floor_bytes: 2.4 * 1024 ** 3,
      messages: 1,
    }
    expect(rowReason({ ...quiet, disk_wait: memory }, 'waiting', 'list')).toBe(
      'Waits for memory: 1.2 GB free, needs 2.4 GB',
    )
  })
})
