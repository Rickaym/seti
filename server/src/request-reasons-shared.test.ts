import fs from 'node:fs'
import { askRuleReason, everyCallReason, REQUEST_REASONS, routineReason, RUNTIME_NAMES } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { TOO_LONG } from './policy/command-size.js'
import { pushReason } from './push-asks.js'

const tool = (reason: string | null) => ({ reason, kind: 'tool' })

/** Every reason argument an ask or review decision in the evaluator passes as a quoted string. */
function literalReasons(): string[] {
  const source = fs.readFileSync(new URL('./policy/evaluate.ts', import.meta.url), 'utf8')
  const calls = source.matchAll(/decision\(([\w'()]+), '[\w-]+', ['"`]/g)
  return [...calls].map((call) => call[1] ?? '').filter((verdict) => !/^'(allow|deny|defer)'$/.test(verdict))
}

describe('routineReason', () => {
  it('follows the routine mark of every fixed reason', () => {
    for (const { text, routine } of Object.values(REQUEST_REASONS)) {
      expect(routineReason(tool(text)), text).toBe(routine)
    }
  })

  it('reads every runtime line and every named Ask rule as routine', () => {
    for (const name of Object.values(RUNTIME_NAMES)) {
      expect(routineReason(tool(everyCallReason(name)))).toBe(true)
    }
    expect(routineReason(tool(askRuleReason('Bash(gh pr merge:*)', false)))).toBe(true)
    expect(routineReason(tool(askRuleReason('Bash(rm:*)', true)))).toBe(true)
  })

  it('keeps unknown text, a long command, a push and an egress write on the card', () => {
    expect(routineReason(tool('No rule allows this command'))).toBe(false)
    expect(routineReason(tool(TOO_LONG))).toBe(false)
    expect(routineReason(tool(null))).toBe(false)
    const push = pushReason([{ action: 'push', target: 'someone/tool', owner: 'someone' }])
    expect(routineReason(tool(`${push}. ${askRuleReason('Bash(git push:*)', false)}`))).toBe(false)
    expect(routineReason({ reason: askRuleReason('Bash(gh pr merge:*)', false), kind: 'egress' })).toBe(false)
  })

  it('leaves the evaluator no ask or review reason outside the shared list', () => {
    expect(literalReasons()).toEqual([])
  })
})
