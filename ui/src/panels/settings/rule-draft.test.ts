import type { PermissionRule } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { readDraft } from './rule-draft'

const rule = (behavior: PermissionRule['behavior'], text: string): PermissionRule => ({
  id: 1,
  task_id: null,
  behavior,
  rule: text,
  created_at: '2026-12-02T00:00:00.000Z',
  hits: 0,
  last_hit_at: null,
  hits_since: null,
})

describe('readDraft', () => {
  it('reads one new rule as a single rule, not a list', () => {
    expect(readDraft('Bash(git push origin main)', 'allow', [])).toMatchObject({
      listed: false,
      blocked: false,
      sending: ['Bash(git push origin main)'],
    })
  })

  it('sends new rules and those that change mode, and skips those already there', () => {
    const draft = readDraft('Read mcp__a__b, mcp__a__c', 'allow', [rule('allow', 'Read'), rule('ask', 'mcp__a__b')])
    expect(draft.listed).toBe(true)
    expect(draft.sending).toEqual(['mcp__a__b', 'mcp__a__c'])
    expect(draft.items.map((item) => item.outcome.kind)).toEqual(['there', 'moves', 'new'])
  })

  it('blocks adding while a rule is invalid, the list cannot split, or nothing is new', () => {
    expect(readDraft('Read bad!', 'allow', []).blocked).toBe(true)
    expect(readDraft('Read Bash(x', 'allow', []).blocked).toBe(true)
    expect(readDraft('Read Write', 'allow', [rule('allow', 'Read'), rule('allow', 'Write')]).blocked).toBe(true)
  })

  it('leaves one rule, even an invalid or unfinished one, to the single rule form', () => {
    expect(readDraft('PushTo(acme)', 'deny', []).listed).toBe(false)
    expect(readDraft('Read', 'allow', [rule('allow', 'Read')]).listed).toBe(false)
    expect(readDraft('Bash(git pu', 'allow', []).listed).toBe(false)
    expect(readDraft('Read PushTo(acme)', 'deny', []).items[1]?.outcome).toMatchObject({ kind: 'invalid' })
  })
})
