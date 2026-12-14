import type { EventOf } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { splitOutcome, turnEndParts, turnEndText } from '@/lib/turn-end'

type TurnEnd = EventOf<'turn.ended'>

const UNPRICED: TurnEnd = {
  v: 1,
  thread: '',
  type: 'turn.ended',
  turnId: 't1',
  status: 'ok',
  result: '',
  cause: 'input',
  answered: [],
  steps: 4,
  durationMs: 13_000,
}

const end = (over: Partial<TurnEnd> = {}): TurnEnd => ({ ...UNPRICED, costUsd: 0.29, ...over })

const failed = (ending?: NonNullable<TurnEnd['ending']>) =>
  end({ status: 'error', ...(ending === undefined ? {} : { ending }), steps: 31, durationMs: 252_000 })

describe('turnEndParts', () => {
  it('reads as today without edits', () => {
    expect(turnEndText(turnEndParts(end(), false, false))).toBe('Turn done \u00b7 4 steps \u00b7 13s \u00b7 $0.29')
  })

  it('leaves "Turn done" out of a line with edits and keeps the facts', () => {
    const parts = turnEndParts(end(), false, true)
    expect(parts).toEqual({ outcome: null, failed: false, steps: '4 steps', duration: '13s', cost: ['$0.29'] })
    expect(turnEndText(parts)).toBe('4 steps \u00b7 13s \u00b7 $0.29')
  })

  it('keeps every failure in its words and the failure tone, with or without edits', () => {
    for (const edited of [false, true]) {
      expect(turnEndParts(failed('turn_limit'), false, edited)).toMatchObject({
        outcome: 'Turn failed: hit the step limit',
        failed: true,
        steps: '31 steps',
        duration: '4m 12s',
      })
      expect(turnEndParts(failed('error'), false, edited).outcome).toBe('Turn failed: error during execution')
      expect(turnEndParts(failed('budget_limit'), false, edited).outcome).toBe('Turn failed: hit the budget limit')
      expect(turnEndParts(failed('retry_limit'), false, edited).outcome).toBe('Turn failed: no valid structured output')
      expect(turnEndParts(failed(), false, edited).outcome).toBe('Turn failed')
    }
    const other = end({ status: 'error', ending: 'other', error: 'error_rate_limited' })
    expect(turnEndParts(other, false, true).outcome).toBe('Turn failed: error rate limited')
  })

  it('keeps an interrupted turn in words and out of the failure tone', () => {
    for (const edited of [false, true]) {
      expect(turnEndParts(failed('error'), true, edited)).toMatchObject({ outcome: 'Turn interrupted', failed: false })
      expect(turnEndParts(end(), true, edited)).toMatchObject({ outcome: 'Turn interrupted', failed: false })
    }
  })

  it('shows an estimated cost with its tokens, and no cost when there is none', () => {
    const estimated = end({ costEstimated: true, usage: { input: 1200, output: 300 } })
    expect(turnEndParts(estimated, false, true).cost).toEqual(['1.5k tokens', '$0.29 estimated'])
    const unpriced = turnEndParts(UNPRICED, false, true)
    expect(unpriced.cost).toEqual([])
    expect(turnEndText(unpriced)).toBe('4 steps \u00b7 13s')
  })

  it('splits an outcome into the lead a narrow line keeps and the reason it may cut', () => {
    expect(splitOutcome('Turn failed: hit the step limit')).toEqual(['Turn failed', ': hit the step limit'])
    expect(splitOutcome('Turn failed')).toEqual(['Turn failed', ''])
    expect(splitOutcome('Turn interrupted')).toEqual(['Turn interrupted', ''])
  })
})
