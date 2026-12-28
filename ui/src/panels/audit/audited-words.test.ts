import type { AuditedCall } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { byDay, didWords, endWords } from '@/panels/audit/audited-words'

const NOW = new Date(2026, 5, 12, 9, 0).getTime()

const call = (over: Partial<AuditedCall> = {}): AuditedCall => ({
  id: 'one',
  task_id: 'agent',
  task_title: 'Agent',
  tool_name: 'Bash',
  call_id: 'call',
  message_id: null,
  summary: 'gh pr merge 3',
  plain: null,
  prs: [],
  branch: null,
  input: '{}',
  rule: 'GitHub(merge)',
  rule_global: true,
  rule_now: 'audit',
  state: 'done',
  created_at: new Date(NOW).toISOString(),
  ended_at: null,
  seen_at: null,
  ...over,
})

const pr = (state: 'open' | 'merged') => ({
  repo: 'acme/web',
  number: 3,
  url: 'https://github.com/acme/web/pull/3',
  title: 'Fix',
  state,
  ci: null,
})

describe('a saved call in words', () => {
  it('says a merge merged only when its PR did, and names the branch', () => {
    expect(endWords(call({ branch: 'develop', prs: [pr('merged')] }))).toBe('Merged into develop')
    expect(endWords(call({ branch: 'develop', prs: [pr('open')], state: 'failed' }))).toBe('Failed, into develop')
    expect(endWords(call({ state: 'unknown' }))).toBe('No result seen')
  })

  it('says what it did by its plain words, then its summary, then its tool', () => {
    const plain = {
      actions: [{ text: 'Merge acme/web#3', title: null, quoted: false }],
      others: 0,
      note: null,
      warn: false,
      quick: false,
      message: null,
      sends: false,
      edit: null,
      email: null,
      steps: null,
      accounted: true,
    }
    expect(didWords(call({ plain }))).toBe('Merge acme/web#3')
    expect(didWords(call())).toBe('gh pr merge 3')
    expect(didWords(call({ summary: '' }))).toBe('Bash')
  })

  it('groups by day, keeping the order', () => {
    const at = (days: number, id: string) =>
      call({ id, created_at: new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString() })
    const days = byDay([at(0, 'a'), at(0, 'b'), at(1, 'c'), at(5, 'd')], NOW)
    expect(days.map((day) => day.calls.map((one) => one.id))).toEqual([['a', 'b'], ['c'], ['d']])
    expect(days.slice(0, 2).map((day) => day.label)).toEqual(['Today', 'Yesterday'])
  })
})
