import { describe, expect, it } from 'vitest'
import { createRetypeSlots, RETYPE_MAX_MS, retypePlan, retypeTexts, textAt } from '@/lib/retype'

describe('retypeTexts', () => {
  it('erases only back to where the texts differ, then types the rest', () => {
    expect(retypeTexts('Run the tests', 'Run the lint')).toEqual([
      'Run the test',
      'Run the tes',
      'Run the te',
      'Run the t',
      'Run the ',
      'Run the l',
      'Run the li',
      'Run the lin',
      'Run the lint',
    ])
  })

  it('erases everything when the texts share nothing, types only from empty and erases only to empty', () => {
    expect(retypeTexts('ab', 'cd')).toEqual(['a', '', 'c', 'cd'])
    expect(retypeTexts('', 'Go')).toEqual(['G', 'Go'])
    expect(retypeTexts('Go', '')).toEqual(['G', ''])
    expect(retypeTexts('Same', 'Same')).toEqual([])
  })

  it('types on from a shorter text without erasing, and keeps a character made of two code units', () => {
    expect(retypeTexts('Run', 'Runs')).toEqual(['Runs'])
    expect(retypeTexts('Ship \u{1F680}', 'Ship')).toEqual(['Ship ', 'Ship'])
  })

  it('retargets from the text shown mid-change, not from where the change began', () => {
    const toFirst = retypeTexts('Run the tests', 'Run the lint')
    const shown = toFirst[6] ?? ''
    expect(shown).toBe('Run the li')
    expect(retypeTexts(shown, 'Run the build')).toEqual([
      'Run the l',
      'Run the ',
      'Run the b',
      'Run the bu',
      'Run the bui',
      'Run the buil',
      'Run the build',
    ])
  })
})

describe('retypePlan', () => {
  const steady = () => 0.5

  it('erases quicker than it types', () => {
    const plan = retypePlan('ab', 'cd', steady)
    expect(plan.map((step) => step.text)).toEqual(['a', '', 'c', 'cd'])
    expect(plan.map((step) => step.at)).toEqual([15, 30, 57, 84])
  })

  it('fits a long change within the cap and ends on the new text', () => {
    const plan = retypePlan('x'.repeat(200), 'y'.repeat(200), steady)
    expect(plan.at(-1)).toEqual({ text: 'y'.repeat(200), at: RETYPE_MAX_MS })
    expect(textAt(plan, 0)).toBeNull()
    expect(textAt(plan, RETYPE_MAX_MS * 2)).toBe('y'.repeat(200))
  })

  it('varies each step slightly within its range', () => {
    const plan = retypePlan('', 'abc', () => 1)
    expect(plan.map((step) => step.at)).toEqual([32, 64, 96])
  })
})

describe('createRetypeSlots', () => {
  it('lets only a handful of lines retype at once', () => {
    const slots = createRetypeSlots(2)
    expect([slots.take(), slots.take(), slots.take()]).toEqual([true, true, false])
    slots.give()
    expect(slots.take()).toBe(true)
  })
})
