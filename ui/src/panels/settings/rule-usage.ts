import { countedSince, ruleStale, type PermissionRule } from '@seti/shared'

const MINUTE_S = 60
const HOUR_S = 3600
const DAY_S = 86_400

const unit = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** How long ago `iso` was, in words: "just now", "5 minutes ago", "3 days ago". */
export function agoWords(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (seconds < MINUTE_S) {
    return 'just now'
  }
  if (seconds < HOUR_S) {
    return `${unit(Math.floor(seconds / MINUTE_S), 'minute')} ago`
  }
  if (seconds < DAY_S) {
    return `${unit(Math.floor(seconds / HOUR_S), 'hour')} ago`
  }
  return `${unit(Math.floor(seconds / DAY_S), 'day')} ago`
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** What a rule's row says of its use, and whether it has gone stale. */
export interface RuleUsage {
  text: string
  stale: boolean
}

/**
 * "12 hits, last 3 days ago", or "Never matched"; a rule made before Seti counted hits says
 * since when it has not matched instead.
 */
export function ruleUsage(rule: PermissionRule, now: number = Date.now()): RuleUsage {
  const stale = ruleStale(rule, now)
  if (rule.hits > 0 && rule.last_hit_at !== null) {
    return { text: `${unit(rule.hits, 'hit')}, last ${agoWords(rule.last_hit_at, now)}`, stale }
  }
  const text = rule.hits_since === null ? 'Never matched' : `No match since ${day(countedSince(rule))}`
  return { text, stale }
}
