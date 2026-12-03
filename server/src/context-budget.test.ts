import { smallWindow } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { fitSeti, roomNote, type Section } from './context-budget.js'

const WINDOW = 64_000
const words = (tokens: number) => 'abcd'.repeat(tokens)

const section = (name: string, tokens: number, trim: number | null, lean: string | null = null): Section => ({
  text: `${name}:${words(tokens)}`,
  lean,
  trim,
})

describe("fitting Seti's part into a declared window", () => {
  it('sends everything while it fits in 15 percent of the window', () => {
    const fit = fitSeti(WINDOW, { full: 5000, lean: 1000 }, [section('rules', 1000, null), section('guide', 1000, 3)])
    expect(fit.leanTools).toBe(false)
    expect(fit.texts.map((text) => text.split(':')[0])).toEqual(['rules', 'guide'])
  })

  it('takes the lean tools and the lines naming them first, and nothing more once it fits', () => {
    const sections = [section('tools line', 100, 0, 'lean tools line'), section('knowledge', 2000, 1)]
    const fit = fitSeti(WINDOW, { full: 9000, lean: 2000 }, sections)
    expect(fit.leanTools).toBe(true)
    expect(fit.texts).toEqual(['lean tools line', sections[1]?.text])
    expect(fit.tokens).toBeLessThanOrEqual(WINDOW * 0.15)
  })

  it('trims sections in their order, lowest first, until the part fits', () => {
    const sections = [
      section('caps', 2000, 5),
      section('guide', 6000, 3, 'packs'),
      section('knowledge', 3000, 1),
      section('rules', 1000, null),
    ]
    const fit = fitSeti(WINDOW, { full: 9000, lean: 2000 }, sections)
    expect(fit.texts.map((text) => text.split(':')[0])).toEqual(['caps', 'packs', 'rules'])
  })

  it('never drops a section without a trim, even over budget', () => {
    const fit = fitSeti(WINDOW, { full: 9000, lean: 2000 }, [section('rules', 20_000, null), section('pack', 10, 2)])
    expect(fit.texts.map((text) => text.split(':')[0])).toEqual(['rules'])
    expect(fit.tokens).toBeGreaterThan(WINDOW * 0.15)
  })
})

describe('the room left for the user', () => {
  it('says which of the user parts is largest and by how much they overrun', () => {
    const note = roomNote(WINDOW, [
      { owner: 'runtime', label: "The runtime's own", tokens: 5000 },
      { owner: 'seti', label: "Seti's part", tokens: 4000 },
      { owner: 'user', label: 'Your instructions', tokens: 41_000 },
      { owner: 'user', label: 'The 30 tools of gmail', tokens: 12_000 },
    ])
    expect(note).toBe(
      "Your instructions use about 41k of this model's 64k, 11k more than fits. Shorten it, turn off what this agent does not need, or use a model with a larger window.",
    )
  })

  it('says it in one short line for the start box', () => {
    const parts = [{ owner: 'user' as const, label: 'Your instructions', tokens: 55_000 }]
    expect(roomNote(WINDOW, parts, true)).toBe("Your instructions use about 55k of this model's 64k.")
  })

  it('says nothing while the user parts fit under the compaction limit', () => {
    expect(roomNote(WINDOW, [{ owner: 'user', label: 'Your instructions', tokens: 2000 }])).toBeNull()
  })

  it('counts a declared window under 128k as small and a built-in model as not', () => {
    expect(smallWindow(64_000)).toBe(true)
    expect(smallWindow(200_000)).toBe(false)
    expect(smallWindow(null)).toBe(false)
  })
})
