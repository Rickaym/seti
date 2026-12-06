import { githubRule, githubRuleCovers, type GitHubKind } from '@seti/shared'
import { permissionRules } from './store/permissions.js'

/** What the user's `GitHub(...)` rules say of a write, with the rule that says it. */
export interface RuleVerdict {
  behavior: 'allow' | 'ask' | 'deny'
  rule: string
}

type Behavior = 'deny' | 'ask' | 'allow'

/**
 * How the user's GitHub rules, global and the agent's own, decide a write: Deny over Ask over
 * Allow, as for every rule; an allow covers every kind the write makes. Null when none decides.
 */
export async function githubVerdict(
  taskId: string,
  kinds: readonly GitHubKind[],
  repo: string | null,
): Promise<RuleVerdict | null> {
  const stored = [...(await permissionRules.list(null)), ...(await permissionRules.list(taskId))]
  const rules = stored.flatMap((one) => {
    const parsed = githubRule(one.rule)
    return parsed === null || one.behavior === 'review' ? [] : [{ ...parsed, text: one.rule, behavior: one.behavior }]
  })
  const covering = (behavior: Behavior, kind: GitHubKind) =>
    rules.find((rule) => rule.behavior === behavior && githubRuleCovers(rule, kind, repo))
  for (const behavior of ['deny', 'ask'] as const) {
    const found = kinds.map((kind) => covering(behavior, kind)).find((rule) => rule !== undefined)
    if (found !== undefined) {
      return { behavior, rule: found.text }
    }
  }
  const allows = kinds.map((kind) => covering('allow', kind))
  const [first] = allows
  return first !== undefined && allows.every((rule) => rule !== undefined)
    ? { behavior: 'allow', rule: first.text }
    : null
}
