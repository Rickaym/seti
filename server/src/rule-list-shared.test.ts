import { ruleOutcome, splitRules, withoutRule } from '@seti/shared'
import { describe, expect, it } from 'vitest'

const rules = (text: string) => splitRules(text).rules.map((listed) => listed.rule)

const GMAIL =
  'mcp__gmail__send_message mcp__gmail__reply mcp__gmail__forward mcp__gmail__create_filter mcp__gmail__trash_message mcp__gmail__trash_thread mcp__gmail__mark_message_spam mcp__gmail__mark_thread_spam mcp__gmail__apply_sensitive_message_label mcp__gmail__apply_sensitive_thread_label'

describe('splitRules', () => {
  it('splits the ten Gmail tools pasted on one line', () => {
    expect(rules(GMAIL)).toEqual(GMAIL.split(' '))
    expect(splitRules(GMAIL).error).toBeNull()
  })

  it('keeps a pattern with spaces and colons as one rule', () => {
    expect(rules('Bash(git push origin main) Bash(npm run test:*), mcp__a__b mcp__a__c')).toEqual([
      'Bash(git push origin main)',
      'Bash(npm run test:*)',
      'mcp__a__b',
      'mcp__a__c',
    ])
  })

  it('keeps nested parentheses together', () => {
    expect(rules('Bash(echo $(date) (x)) Read')).toEqual(['Bash(echo $(date) (x))', 'Read'])
  })

  it('splits at newlines, CRLF, tabs and commas, and ignores trailing commas', () => {
    expect(rules('Read,\r\nWrite\t Edit,,\n mcp__x__y,')).toEqual(['Read', 'Write', 'Edit', 'mcp__x__y'])
  })

  it('does not split inside quotes and takes quotes off a quoted rule', () => {
    expect(rules('"mcp__a__b", \'Bash(echo ")")\' Bash(git commit -m "a, b")')).toEqual([
      'mcp__a__b',
      'Bash(echo ")")',
      'Bash(git commit -m "a, b")',
    ])
  })

  it('reads an apostrophe no quote closes as text', () => {
    expect(rules("Bash(echo don't) Read")).toEqual(["Bash(echo don't)", 'Read'])
  })

  it('keeps the first of repeated rules', () => {
    expect(rules('Read Write Read\nWrite')).toEqual(['Read', 'Write'])
  })

  it('names the fragment of an unbalanced parenthesis', () => {
    expect(splitRules('Read Bash(git push origin').error).toBe('A "(" is never closed in Bash(git push origin')
    expect(splitRules('Read Bash)x').error).toBe('A ")" closes nothing in Bash)')
  })

  it('finds nothing in blank text', () => {
    expect(splitRules(' \n,\t').rules).toEqual([])
  })

  it('takes one rule out of the text with its separator', () => {
    const text = 'Read, Write\nEdit'
    const [, write] = splitRules(text).rules
    expect(write === undefined ? text : withoutRule(text, write)).toBe('Read, Edit')
  })
})

describe('ruleOutcome', () => {
  const existing = [
    { behavior: 'ask' as const, rule: 'mcp__gmail__reply' },
    { behavior: 'allow' as const, rule: 'Read' },
    { behavior: 'review' as const, rule: 'mcp__gmail__forward' },
  ]

  it('marks a new rule, one already there and one in another mode', () => {
    expect(ruleOutcome('allow', 'mcp__gmail__send_message', existing)).toEqual({ kind: 'new' })
    expect(ruleOutcome('allow', 'Read', existing)).toEqual({ kind: 'there' })
    expect(ruleOutcome('allow', 'mcp__gmail__reply', existing)).toEqual({ kind: 'moves', from: 'ask' })
  })

  it('lets a review rule sit beside an allow, ask or deny rule', () => {
    expect(ruleOutcome('allow', 'mcp__gmail__forward', existing)).toEqual({ kind: 'new' })
    expect(ruleOutcome('review', 'mcp__gmail__reply', existing)).toEqual({ kind: 'new' })
  })

  it('checks each rule with the single rule validator', () => {
    expect(ruleOutcome('allow', 'not a rule!', existing).kind).toBe('invalid')
    expect(ruleOutcome('review', 'Bash', existing)).toMatchObject({ kind: 'invalid' })
    expect(ruleOutcome('deny', 'PushTo(acme)', existing)).toMatchObject({ kind: 'invalid' })
  })
})
