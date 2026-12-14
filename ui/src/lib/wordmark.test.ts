import { describe, expect, it } from 'vitest'
import { decodeTimeline, NOISE, PHRASE, SETTLE_MS, TOKENS, type Decode } from '@/lib/wordmark'

const words = TOKENS.flatMap((token) => (token.kind === 'word' ? [token] : []))

type State = 'wait' | 'noise' | 'lock'

/** The decode as the logo drew it frame by frame before it ran as one timeline, kept to compare. */
function frameDecode(tail: string, wordAt: number, elapsed: number): { noise: string; state: State }[] {
  return Array.from(tail, (_, index) => {
    const position = wordAt + 1 + index
    const lock = 170 + position * 14
    const tick = Math.floor(Math.min(elapsed, lock) / 70)
    const noise = NOISE.charAt((tick + position * 3) % NOISE.length)
    if (elapsed >= lock) {
      return { noise, state: 'lock' }
    }
    return { noise, state: elapsed >= lock - 120 ? 'noise' : 'wait' }
  })
}

/** What a timeline shows `elapsed` ms after opening: its state and the mark over the letter. */
function shownAt(decode: Decode, elapsed: number): { state: State; mark: string | undefined } {
  let state: State = 'wait'
  if (elapsed >= decode.lockAt) {
    state = 'lock'
  } else if (elapsed >= decode.noiseAt) {
    state = 'noise'
  }
  const step = decode.steps.find((one) => elapsed >= one.start && elapsed < one.end) ?? decode.steps.at(-1)
  return { state, mark: step?.mark }
}

const timelines = words.map((word) => ({ word, decodes: decodeTimeline(word.tail, word.at) }))

describe('wordmark', () => {
  it('spells SETI with its capitals at their places in the phrase', () => {
    expect(words.map((word) => word.capital).join('')).toBe('SETI')
    for (const word of words) {
      expect(PHRASE.slice(word.at, word.at + 1 + word.tail.length)).toBe(word.capital + word.tail)
    }
    expect(TOKENS.flatMap((token) => (token.kind === 'link' ? [token.text] : []))).toEqual(['of'])
  })

  it('matches the frame-by-frame decode at every millisecond: state, mark and lock time', () => {
    for (const { word, decodes } of timelines) {
      expect(decodes.map((decode) => decode.char).join('')).toBe(word.tail)
      for (let elapsed = 0; elapsed <= SETTLE_MS + 100; elapsed++) {
        const frame = frameDecode(word.tail, word.at, elapsed)
        decodes.forEach((decode, index) => {
          const shown = shownAt(decode, elapsed)
          expect(shown.state).toBe(frame[index]?.state)
          if (shown.state !== 'wait') {
            expect(shown.mark).toBe(frame[index]?.noise)
          }
        })
      }
    }
  })

  it('scrambles in thin marks that change with each tick and cover the noise without gaps', () => {
    for (const decode of timelines.flatMap(({ decodes }) => decodes)) {
      expect(decode.lockAt - decode.noiseAt).toBe(120)
      expect(decode.steps[0]?.start).toBe(decode.noiseAt)
      expect(decode.steps.at(-1)?.end).toBe(decode.lockAt)
      expect(decode.steps.length).toBeGreaterThanOrEqual(2)
      expect(decode.steps.length).toBeLessThanOrEqual(3)
      decode.steps.forEach((step, index) => {
        expect(NOISE).toContain(step.mark)
        expect(step.end).toBeGreaterThan(step.start)
        const next = decode.steps[index + 1]
        if (next !== undefined) {
          expect(next.start).toBe(step.end)
          expect(next.mark).not.toBe(step.mark)
        }
      })
    }
  })

  it('locks letters one after another from left to right, the last at SETTLE_MS', () => {
    const times = timelines.flatMap(({ decodes }) => decodes.map((decode) => decode.lockAt))
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b))
    expect(times.at(-1)).toBe(SETTLE_MS)
    expect(SETTLE_MS).toBeGreaterThan(500)
    expect(SETTLE_MS).toBeLessThan(700)
  })
})
