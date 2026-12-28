import { z } from 'zod'
import {
  addPermissionRuleInput,
  CLAUDE_BEHAVIORS,
  PERMISSION_BEHAVIORS,
  permissionRuleText,
  type PermissionBehavior,
  type PermissionRule,
} from './permissions.js'

const LIST_MAX = 300

/** What Seti already knows a tool does that the user should see before allowing it. */
export const RULE_EFFECTS = ['sends', 'deletes'] as const
export type RuleEffect = (typeof RULE_EFFECTS)[number]

export interface RuleEffectOf {
  rule: string
  effect: RuleEffect
}

export const ruleEffectsInput = z.object({ rules: z.array(permissionRuleText).min(1).max(LIST_MAX) })

/** A merge rule that names a branch no repository Seti can read in its scope has. */
export interface RuleBranch {
  rule: string
  scope: string
  branch: string
}

export const ruleBranchesInput = z.object({ rules: z.array(permissionRuleText).min(1).max(50) })

/** Takes back a batch: removes the rules it made and puts back the modes it changed. */
export const undoPermissionRulesInput = z
  .object({
    remove: z.array(z.number().int().positive()).max(LIST_MAX),
    restore: z.array(z.object({ behavior: z.enum(PERMISSION_BEHAVIORS), rule: permissionRuleText })).max(LIST_MAX),
  })
  .refine((input) => input.remove.length + input.restore.length > 0, { message: 'Nothing to undo' })
export type UndoPermissionRulesInput = z.input<typeof undoPermissionRulesInput>

/** One rule of a pasted list, with where it stands in the text so the list can drop it. */
export interface ListedRule {
  rule: string
  start: number
  end: number
}

/** The rules of a pasted list, or what stops it from splitting. */
export interface RuleList {
  rules: ListedRule[]
  error: string | null
}

const SEPARATOR = /[\s,]/
const QUOTES = new Set(['"', "'", '`'])
const FRAGMENT_MAX = 40

const fragment = (text: string) => (text.length > FRAGMENT_MAX ? `${text.slice(0, FRAGMENT_MAX)}...` : text)

const unquoted = (token: string) =>
  token.length >= 2 && QUOTES.has(token.charAt(0)) && token.at(-1) === token.charAt(0)
    ? token.slice(1, -1).trim()
    : token

interface Scan {
  depth: number
  quote: string | null
}

/** The scan after one character of a rule, or null for a `)` that closes nothing. */
function next({ depth, quote }: Scan, ch: string, quotes: boolean): Scan | null {
  if (quote !== null) {
    return { depth, quote: ch === quote ? null : quote }
  }
  if (quotes && QUOTES.has(ch)) {
    return { depth, quote: ch }
  }
  if (ch === '(') {
    return { depth: depth + 1, quote }
  }
  if (ch !== ')') {
    return { depth, quote }
  }
  return depth === 0 ? null : { depth: depth - 1, quote }
}

const unclosed = ({ quote }: Scan) => (quote === null ? 'A "(" is never closed' : `A ${quote} is never closed`)

function scanRules(text: string, quotes: boolean): RuleList {
  const rules: ListedRule[] = []
  let scan: Scan = { depth: 0, quote: null }
  let start = -1
  const push = (end: number) => {
    const rule = start < 0 ? '' : unquoted(text.slice(start, end))
    if (rule !== '') {
      rules.push({ rule, start, end })
    }
    start = -1
  }
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i)
    if (scan.depth === 0 && scan.quote === null && SEPARATOR.test(ch)) {
      push(i)
      continue
    }
    start = start < 0 ? i : start
    const after = next(scan, ch, quotes)
    if (after === null) {
      return { rules, error: `A ")" closes nothing in ${fragment(text.slice(start, i + 1))}` }
    }
    scan = after
  }
  if (scan.quote !== null || scan.depth > 0) {
    return { rules, error: `${unclosed(scan)} in ${fragment(text.slice(start).trim())}` }
  }
  push(text.length)
  return { rules, error: null }
}

/**
 * Splits a typed or pasted list into rules at newlines, commas and whitespace outside parentheses
 * and quotes, so Bash(git push origin main) stays one rule. A quote nothing closes, such as the
 * apostrophe in Bash(echo don't), is read as text. A repeat keeps its first place.
 */
export function splitRules(text: string): RuleList {
  const quoted = scanRules(text, true)
  const list = quoted.error === null ? quoted : scanRules(text, false)
  const result = list.error === null ? list : quoted
  const seen = new Set<string>()
  return {
    error: result.error,
    rules: result.rules.filter(({ rule }) => {
      const fresh = !seen.has(rule)
      seen.add(rule)
      return fresh
    }),
  }
}

/** The text with one listed rule and the separators after it taken out. */
export function withoutRule(text: string, listed: ListedRule): string {
  const rest = text.slice(listed.end).replace(/^[\s,]+/, '')
  return `${text.slice(0, listed.start)}${rest}`.replace(/^[\s,]+/, '')
}

/** What adding a listed rule does: add it, skip it as already there, or move it from a mode. */
export type RuleOutcome =
  | { kind: 'new' }
  | { kind: 'there' }
  | { kind: 'moves'; from: PermissionBehavior }
  | { kind: 'invalid'; reason: string }

/** The behaviors of which a scope holds one per rule; a review rule sits beside any of them. */
export const EXCLUSIVE_BEHAVIORS = [...CLAUDE_BEHAVIORS, 'audit'] as const satisfies readonly PermissionBehavior[]

export const exclusiveBehavior = (behavior: PermissionBehavior): boolean =>
  EXCLUSIVE_BEHAVIORS.some((each) => each === behavior)

/** The mode of the scope's rule a new rule of `behavior` would replace, if any. */
export function replacedBehavior(
  behavior: PermissionBehavior,
  rule: string,
  existing: readonly Pick<PermissionRule, 'behavior' | 'rule'>[],
): PermissionBehavior | null {
  if (!exclusiveBehavior(behavior)) {
    return null
  }
  const other = existing.find(
    (each) => each.rule === rule && each.behavior !== behavior && exclusiveBehavior(each.behavior),
  )
  return other?.behavior ?? null
}

/** What adding `rule` in `behavior` does, checked by the same validator a single rule uses. */
export function ruleOutcome(
  behavior: PermissionBehavior,
  rule: string,
  existing: readonly Pick<PermissionRule, 'behavior' | 'rule'>[],
): RuleOutcome {
  const parsed = addPermissionRuleInput.safeParse({ behavior, rule })
  if (!parsed.success) {
    return { kind: 'invalid', reason: parsed.error.issues[0]?.message ?? 'Check the rule' }
  }
  if (existing.some((each) => each.rule === rule && each.behavior === behavior)) {
    return { kind: 'there' }
  }
  const from = replacedBehavior(behavior, rule, existing)
  return from === null ? { kind: 'new' } : { kind: 'moves', from }
}
