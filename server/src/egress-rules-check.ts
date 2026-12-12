import { githubRule, githubRuleCovers, type GitHubKind } from '@seti/shared'
import { countRuleHits } from './rule-hits.js'
import { permissionRules } from './store/permissions.js'

/** What the user's `GitHub(...)` rules say of a write, with the rule that says it. */
export interface RuleVerdict {
  behavior: 'allow' | 'ask' | 'deny'
  rule: string
}

interface Parsed {
  id: number
  text: string
  behavior: Behavior
}

type Behavior = 'deny' | 'ask' | 'allow'

/** The deciding rules counted as hits, and the verdict that names the first. */
function decided(behavior: Behavior, found: readonly Parsed[]): RuleVerdict {
  countRuleHits([...new Set(found.map((rule) => rule.id))])
  return { behavior, rule: found[0]?.text ?? '' }
}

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
    return parsed === null || one.behavior === 'review'
      ? []
      : [{ ...parsed, id: one.id, text: one.rule, behavior: one.behavior }]
  })
  const covering = (behavior: Behavior, kind: GitHubKind) =>
    rules.find((rule) => rule.behavior === behavior && githubRuleCovers(rule, kind, repo))
  for (const behavior of ['deny', 'ask'] as const) {
    const found = kinds.map((kind) => covering(behavior, kind)).find((rule) => rule !== undefined)
    if (found !== undefined) {
      return decided(behavior, [found])
    }
  }
  const allows = kinds.map((kind) => covering('allow', kind))
  const every = allows.filter((rule) => rule !== undefined)
  return every.length > 0 && every.length === allows.length ? decided('allow', every) : null
}
