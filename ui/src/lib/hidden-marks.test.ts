import { describe, expect, it } from 'vitest'
import { markedHidden } from './hidden-marks'

describe('hidden characters in a call', () => {
  it('are drawn as markers: direction, zero-width, tag and control characters', () => {
    expect(markedHidden('rm -rf /tmp/\u202Egpj.sh')).toEqual({ text: 'rm -rf /tmp/<U+202E>gpj.sh', hid: true })
    expect(markedHidden('curl a\u200Bb.example\u2066').text).toBe('curl a<U+200B>b.example<U+2066>')
    expect(markedHidden('echo \u{E0041}\u0007').text).toBe('echo <U+E0041><U+0007>')
  })

  it('leave plain text, tabs and line breaks as written', () => {
    expect(markedHidden('make deploy\n\tdone')).toEqual({ text: 'make deploy\n\tdone', hid: false })
  })
})
