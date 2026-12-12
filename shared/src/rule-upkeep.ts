import type { PermissionRule } from './permissions.js'

/** A rule that decided no call for this many days goes stale, as one never matched in as long. */
export const RULE_STALE_DAYS = 30

const DAY_MS = 86_400_000

/** When Seti began counting the rule's hits: when it was made, or when counting began. */
export const countedSince = (rule: Pick<PermissionRule, 'created_at' | 'hits_since'>): string =>
  rule.hits_since ?? rule.created_at

/**
 * Whether the rule decided no call in the last `RULE_STALE_DAYS` days: its last match is older,
 * or it never matched and Seti has counted it at least that long.
 */
export function ruleStale(
  rule: Pick<PermissionRule, 'created_at' | 'hits_since' | 'last_hit_at'>,
  at: number = Date.now(),
): boolean {
  const since = Date.parse(rule.last_hit_at ?? countedSince(rule))
  return Number.isFinite(since) && at - since >= RULE_STALE_DAYS * DAY_MS
}
