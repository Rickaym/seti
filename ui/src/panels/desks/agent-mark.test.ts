import { describe, expect, it } from 'vitest'
import { agentWords, startsLikeSeti } from './agent-mark'

describe('names that start like Seti', () => {
  it('are caught whatever their case, width or look-alike letters', () => {
    for (const name of [
      'Seti',
      'SETI security',
      '  seti: sign in again',
      '\uff33\uff45\uff54\uff49',
      '\u0455\u0435ti',
      'Set1',
      '"Seti"',
    ]) {
      expect(startsLikeSeti(name), name).toBe(true)
    }
    for (const name of ['Onboarding helper', 'Settings', 'A seti agent']) {
      expect(startsLikeSeti(name), name).toBe(false)
    }
  })

  it('are quoted where a desk shows them, and other names are left as written', () => {
    expect(agentWords('Seti security')).toBe('\u201cSeti security\u201d')
    expect(agentWords('Onboarding helper')).toBe('Onboarding helper')
  })
})
