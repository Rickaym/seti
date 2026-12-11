import type { AgentTodo } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { stepCount } from './calm/row-meta'
import { leadLine, planProgress, stepNow } from './plan-progress'

const todo = (status: AgentTodo['status'], content: string): AgentTodo => ({
  id: content,
  content,
  status,
  active_form: status === 'in_progress' ? `${content}ing` : null,
})

const PLAN = [
  todo('completed', 'Read'),
  todo('completed', 'Plan'),
  todo('in_progress', 'Fix'),
  todo('pending', 'Test'),
  todo('pending', 'Ship'),
]

describe('planProgress', () => {
  it('counts the steps completed, not the one under way, so the header and a row agree', () => {
    expect(planProgress(PLAN)).toMatchObject({ done: 2, total: 5, text: '2 of 5', short: '2/5' })
    expect(stepCount({ todos: PLAN })).toEqual({ text: '2/5', label: '2 of 5 steps done' })
  })

  it('names the step under way, else the next one, else none', () => {
    const plan = planProgress(PLAN)
    expect(plan === null ? null : leadLine(plan)).toBe('Now: Fixing')
    const waiting = planProgress([todo('completed', 'Read'), todo('pending', 'Test')])
    expect(waiting === null ? null : leadLine(waiting)).toBe('Next: Test')
    const finished = planProgress([todo('completed', 'Read')])
    expect(finished === null ? null : leadLine(finished)).toBe('All done')
    expect(stepNow(PLAN)).toBe('Fixing')
    expect(stepNow([todo('pending', 'Test')])).toBeNull()
  })

  it('is null without a plan', () => {
    expect(planProgress([])).toBeNull()
  })
})
