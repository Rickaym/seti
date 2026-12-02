import {
  ruleOutcome,
  splitRules,
  type ListedRule,
  type PermissionBehavior,
  type PermissionRule,
  type RuleOutcome,
} from '@seti/shared'

/** One rule of the field's list and what adding it would do. */
interface DraftRule {
  listed: ListedRule
  outcome: RuleOutcome
}

/** The field's text read as a list of rules against the scope's own. */
export interface RuleDraft {
  items: DraftRule[]
  error: string | null
  /** The rules Add sends: new ones and those that change mode. */
  sending: string[]
  /** The modes the changed rules had, which Undo puts back. */
  restore: { behavior: PermissionBehavior; rule: string }[]
  /** Whether the field holds a list; one rule, or a fragment of one, adds as a single rule. */
  listed: boolean
  blocked: boolean
}

export function readDraft(text: string, behavior: PermissionBehavior, rules: readonly PermissionRule[]): RuleDraft {
  const list = splitRules(text)
  const items = list.rules.map((listed) => ({ listed, outcome: ruleOutcome(behavior, listed.rule, rules) }))
  const sending = items.filter(({ outcome }) => outcome.kind === 'new' || outcome.kind === 'moves')
  return {
    items,
    error: list.error,
    sending: sending.map(({ listed }) => listed.rule),
    restore: items.flatMap(({ listed, outcome }) =>
      outcome.kind === 'moves' ? [{ behavior: outcome.from, rule: listed.rule }] : [],
    ),
    listed: items.length > 1 || (list.error !== null && items.length > 0),
    blocked: list.error !== null || items.some(({ outcome }) => outcome.kind === 'invalid') || sending.length === 0,
  }
}
