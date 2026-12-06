import { afterEach, describe, expect, it, vi } from 'vitest'
import { spend, withinBudget } from './budget.js'
import { decideWithin } from './decide-within.js'
import { claudeCall, contextOf } from './policy-fixtures.js'

const SECRET = 'echo hunter2-should-never-show'

/** A guard that never finishes on its own, as a reader stuck on some input would. */
const stuck = () => {
  for (;;) {
    spend()
  }
}

describe('the decision time budget', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns the work when it finishes and null when it runs past the budget', () => {
    expect(withinBudget(1000, () => 'done')).toBe('done')
    expect(withinBudget(5, stuck)).toBeNull()
    const broken = () => {
      throw new SyntaxError('broken')
    }
    expect(() => withinBudget(1000, broken)).toThrow(SyntaxError)
  })

  it('holds a call whose decision runs past it, with one line naming its tool and size', () => {
    const lines: string[] = []
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      lines.push(String(chunk))
      return true
    })
    const ctx = { ...contextOf({ mode: 'bypass' }), guard: stuck }
    const decision = decideWithin(claudeCall('Bash', { command: SECRET }), ctx, 5)
    expect(decision).toMatchObject({ verdict: 'ask', step: 'unreadable', rule: null })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^heap: a permission decision ran past 5 ms and was stopped; tool Bash, \d+\.\d KB\n$/)
    expect(lines.join('')).not.toContain('hunter2')
  })

  it('leaves a decision that finishes in time as it is', () => {
    const decision = decideWithin(claudeCall('Bash', { command: 'ls' }), contextOf({ mode: 'bypass' }))
    expect(decision.verdict).toBe('allow')
  })
})
