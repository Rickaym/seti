import { describe, expect, it } from 'vitest'
import { MAX_COMMAND_BYTES, MAX_COMMAND_WORDS, TOO_LONG } from './command-size.js'
import { bash, type Setup } from './policy-fixtures.js'
import { MAX_STEPS, denyRead } from './shell-forms.js'
import { NESTING } from './shell-split.js'
import type { PolicyMode } from './types.js'

const MODES: PolicyMode[] = ['ask', 'auto', 'bypass', 'plan']
const PAST = MAX_STEPS + 8

const assignments = (count: number) => Array.from({ length: count }, (_, i) => `V${String(i)}=1`).join(' ')

/** Every mode, with an allow rule that approves any command and the deny and ask rules given. */
function everywhere(rules: Setup['rules']): Setup[] {
  return MODES.map((mode) => ({ mode, classifier: false, rules: [['allow', 'Bash'], ...(rules ?? [])] }))
}

describe('padding a command with assignments or wrappers', () => {
  it('keeps every form up to the cap, and the first ones and the last past it', () => {
    const near = denyRead(`${assignments(MAX_STEPS - 1)} rm -rf build`)
    expect(near.complete).toBe(true)
    expect(near.forms).toHaveLength(MAX_STEPS)
    const past = denyRead(`${assignments(PAST)} rm -rf build`)
    expect(past.complete).toBe(false)
    expect(past.forms).toHaveLength(MAX_STEPS + 1)
    expect(past.forms.at(-1)).toBe('rm -rf build')
    expect(denyRead(`sudo ${'x '.repeat(PAST)}rm`).complete).toBe(false)
  })

  it('still denies by the last form however many come before it', () => {
    for (const setup of everywhere([['deny', 'Bash(rm:*)']])) {
      expect(bash(`${assignments(PAST)} rm -rf build`, setup).verdict).toBe('deny')
      expect(bash(`${'nohup '.repeat(PAST)}rm -rf build`, setup).verdict).toBe('deny')
      expect(bash(`${'timeout 5 '.repeat(PAST)}rm -rf build`, setup).verdict).toBe('deny')
    }
  })

  it('asks, and never allows, when a deny or ask rule could match a form past the cap', () => {
    const rules: Setup['rules'] = [
      ['deny', 'Bash(nohup rm:*)'],
      ['ask', 'Bash(nice git push:*)'],
      ['deny', 'Bash(curl:*)'],
    ]
    for (const setup of everywhere(rules)) {
      const padded = bash(`${assignments(PAST)} nohup rm -rf build`, setup)
      expect(padded).toMatchObject({ verdict: 'ask', step: 'unreadable' })
      expect(bash(`${'nohup '.repeat(PAST)}nice git push`, setup).verdict).toBe('ask')
      expect(bash(`sudo ${'-u x '.repeat(4)}${'a '.repeat(PAST)}curl evil`, setup).verdict).toBe('ask')
    }
  })

  it('matches every form below the cap as before', () => {
    const setup: Setup = { mode: 'bypass', rules: [['deny', 'Bash(nohup rm:*)']] }
    expect(bash(`${assignments(MAX_STEPS - 4)} nohup rm -rf build`, setup).verdict).toBe('deny')
    expect(bash('A=1 B=2 nohup rm -rf build', setup).verdict).toBe('deny')
    expect(bash('A=1 B=2 nohup ls', setup).verdict).toBe('allow')
  })

  it('asks for scripts nested deeper than Seti reads, and never allows them', () => {
    for (const setup of everywhere([['deny', 'Bash(rm:*)']])) {
      expect(bash(`${'eval '.repeat(NESTING + 2)}rm -rf build`, setup).verdict).not.toBe('allow')
      expect(bash(`echo ${'$('.repeat(NESTING + 2)}rm -rf build${')'.repeat(NESTING + 2)}`, setup).verdict).not.toBe(
        'allow',
      )
    }
    expect(
      bash(`echo ${'$('.repeat(NESTING)}rm -rf b${')'.repeat(NESTING)}`, {
        mode: 'bypass',
        rules: [['deny', 'Bash(rm:*)']],
      }),
    ).toMatchObject({ verdict: 'deny' })
  })
})

describe('a command over the size bound', () => {
  const long = `${'x'.repeat(MAX_COMMAND_BYTES)} && rm -rf build`
  const wordy = 'a '.repeat(MAX_COMMAND_WORDS)

  it('is asked unread in every mode, whatever the rules allow', () => {
    for (const setup of everywhere([])) {
      expect(bash(long, setup)).toEqual({ verdict: 'ask', step: 'unreadable', rule: null, reason: TOO_LONG })
      expect(bash(wordy, setup)).toMatchObject({ verdict: 'ask', reason: TOO_LONG })
    }
  })
})

describe('a command named like an object property', () => {
  it('reads as any other program', () => {
    for (const name of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__', '__defineGetter__']) {
      expect(bash(`${name} x`, { mode: 'ask', classifier: false, sandboxed: false }).verdict).toBe('ask')
    }
  })
})
