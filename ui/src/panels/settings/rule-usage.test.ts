import type { PermissionRule } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { agoWords, ruleUsage } from './rule-usage'

const NOW = Date.parse('2026-12-12T12:00:00.000Z')
const DAY_MS = 86_400_000
const ago = (days: number) => new Date(NOW - days * DAY_MS).toISOString()

const rule = (over: Partial<PermissionRule>): PermissionRule => ({
  id: 1,
  task_id: null,
  behavior: 'allow',
  rule: 'Bash(pnpm test)',
  created_at: ago(1),
  hits: 0,
  last_hit_at: null,
  hits_since: null,
  ...over,
})

describe('ruleUsage', () => {
  it('counts hits and says when the rule last matched', () => {
    expect(ruleUsage(rule({ hits: 12, last_hit_at: ago(3) }), NOW)).toEqual({
      text: '12 hits, last 3 days ago',
      stale: false,
    })
    expect(ruleUsage(rule({ hits: 1, last_hit_at: ago(0) }), NOW).text).toBe('1 hit, last just now')
  })

  it('goes stale after 30 days without a match, or 30 days unmatched since it was made', () => {
    expect(ruleUsage(rule({ hits: 4, last_hit_at: ago(30), created_at: ago(90) }), NOW).stale).toBe(true)
    expect(ruleUsage(rule({ hits: 4, last_hit_at: ago(29), created_at: ago(90) }), NOW).stale).toBe(false)
    expect(ruleUsage(rule({ created_at: ago(31) }), NOW)).toEqual({ text: 'Never matched', stale: true })
    expect(ruleUsage(rule({ created_at: ago(5) }), NOW)).toEqual({ text: 'Never matched', stale: false })
  })

  it('counts a rule made before hits were counted from when counting began', () => {
    const old = rule({ created_at: ago(400), hits_since: ago(2) })
    expect(ruleUsage(old, NOW).stale).toBe(false)
    expect(ruleUsage(old, NOW).text).toMatch(/^No match since /)
  })
})

describe('agoWords', () => {
  it('words minutes, hours and days', () => {
    expect(agoWords(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('5 minutes ago')
    expect(agoWords(new Date(NOW - 3_600_000).toISOString(), NOW)).toBe('1 hour ago')
    expect(agoWords(ago(2), NOW)).toBe('2 days ago')
  })
})
