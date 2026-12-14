/** What SETI stands for, decoded out of the header logo on hover. */
export const PHRASE = 'Swarms of Extra Tactical Individuals'

/** How long each noise glyph holds before the next one, in milliseconds. */
const TICK_MS = 70

/** Thin, even-weight marks so the scramble reads as a quiet readout rather than static. */
export const NOISE = ':-/.'

/** A word of the phrase: its capital is a letter of SETI, or it is a small connecting word. */
export type Token =
  { kind: 'word'; capital: string; tail: string; letter: number; at: number } | { kind: 'link'; text: string }

/** One noise mark a tail letter shows, from `start` until `end` ms after opening. */
export interface NoiseStep {
  mark: string
  start: number
  end: number
}

/** A tail letter's decode: noise from `noiseAt`, its marks in turn, then itself from `lockAt`. */
export interface Decode {
  char: string
  noiseAt: number
  lockAt: number
  steps: NoiseStep[]
}

function tokenize(phrase: string): Token[] {
  const tokens: Token[] = []
  let at = 0
  let letter = 0
  for (const text of phrase.split(' ')) {
    if (/^[A-Z]/.test(text)) {
      tokens.push({ kind: 'word', capital: text.slice(0, 1), tail: text.slice(1), letter, at })
      letter += 1
    } else {
      tokens.push({ kind: 'link', text })
    }
    at += text.length + 1
  }
  return tokens
}

export const TOKENS = tokenize(PHRASE)

const LOCK_START_MS = 170
const LOCK_STEP_MS = 14
const SCRAMBLE_MS = 120

/** When the letter at `position` in the phrase locks: one even sweep from left to right. */
const lockAt = (position: number) => LOCK_START_MS + position * LOCK_STEP_MS

/** Milliseconds after opening by which every letter has locked. */
export const SETTLE_MS = lockAt(PHRASE.length - 1)

/** The mark the letter at `position` shows during the noise tick `tick`. */
const markAt = (tick: number, position: number) => NOISE.charAt((tick + position * 3) % NOISE.length)

/** The marks a letter shows between `from` and `to`, one per tick of the shared noise clock. */
function noiseSteps(position: number, from: number, to: number): NoiseStep[] {
  const steps: NoiseStep[] = []
  for (let tick = Math.floor(from / TICK_MS); tick * TICK_MS < to; tick++) {
    steps.push({
      mark: markAt(tick, position),
      start: Math.max(from, tick * TICK_MS),
      end: Math.min(to, (tick + 1) * TICK_MS),
    })
  }
  return steps
}

/** The tail of the word at `at` as a timeline, worked out once: wait, noise, then the letter. */
export function decodeTimeline(tail: string, at: number): Decode[] {
  return Array.from(tail, (char, index): Decode => {
    const position = at + 1 + index
    const lock = lockAt(position)
    const noiseAt = lock - SCRAMBLE_MS
    return { char, noiseAt, lockAt: lock, steps: noiseSteps(position, noiseAt, lock) }
  })
}
