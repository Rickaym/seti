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
  /** Whether the field shows its rules as a list rather than one rule. */
  listed: boolean
  blocked: boolean
}

export function readDraft(text: string, behavior: PermissionBehavior, rules: readonly PermissionRule[]): RuleDraft {
  const list = splitRules(text)
  const items = list.rules.map((listed) => ({ listed, outcome: ruleOutcome(behavior, listed.rule, rules) }))
  const sending = items.filter(({ outcome }) => outcome.kind === 'new' || outcome.kind === 'moves')
  const [only] = items
  return {
    items,
    error: list.error,
    sending: sending.map(({ listed }) => listed.rule),
    listed: list.error !== null || items.length > 1 || (only !== undefined && only.outcome.kind !== 'new'),
    blocked: list.error !== null || items.some(({ outcome }) => outcome.kind === 'invalid') || sending.length === 0,
  }
}
