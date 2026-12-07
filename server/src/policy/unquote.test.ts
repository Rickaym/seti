import { describe, expect, it } from 'vitest'
import { unquote } from './shell-forms.js'

/** The expression each module once kept its own copy of, as the oracle the shared one must match. */
const oracle = (word: string) => word.replace(/\\(.)/g, '$1').replace(/["']/g, '')

const ALPHABET = ['a', 'Z', '0', '-', '/', '.', '*', '$', ' ', '"', "'", '\\', '`', '\n', '\t', '=', '\u00e9']

/** A seeded generator, so a failure names a word that fails again on the next run. */
function* words(count: number): Generator<string> {
  let seed = 0x5e71
  const next = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
    return seed
  }
  for (let i = 0; i < count; i += 1) {
    yield Array.from({ length: next() % 12 }, () => ALPHABET[next() % ALPHABET.length] ?? '').join('')
  }
}

describe('unquote', () => {
  it('matches the expression every copy used, on 20,000 generated words', () => {
    for (const word of words(20_000)) {
      expect(unquote(word), JSON.stringify(word)).toBe(oracle(word))
    }
  })

  it('leaves a word without quotes or backslashes as it is', () => {
    for (const word of words(5000)) {
      const plain = word.replace(/["'\\]/g, '')
      expect(unquote(plain)).toBe(plain)
    }
  })

  it('resolves escapes and drops quotes the way allow rules read a word', () => {
    expect(unquote(`"it's"`)).toBe('its')
    expect(unquote(`a\\ b`)).toBe('a b')
    expect(unquote(`'--force'`)).toBe('--force')
    expect(unquote(`\\"`)).toBe('')
  })
})
