import { githubRule, githubRuleCovers, type GitHubKind, type GitHubRule } from '@seti/shared'
import type { AuditedBy } from './audited-calls.js'
import { countRuleHits } from './rule-hits.js'
import { permissionRules } from './store/permissions.js'

/** What the user's `GitHub(...)` rules say of a write, with the rule that says it. */
export type RuleVerdict =
  | { behavior: 'allow' | 'ask' | 'deny'; rule: string }
  /** A rule names the merge's branch, which GitHub did not say, so the merge asks. */
  | { behavior: 'unread'; rule: string }
  /** Once saved the write runs, by the rules when they cover all of it, else by what else may. */
  | { behavior: 'audit'; rule: string; by: AuditedBy; covers: boolean }

/** A write as the rules read it; `targets` says which branches a merge goes into, null if unknown. */
export interface RuledWrite {
  kinds: readonly GitHubKind[]
  repo: string | null
  targets: () => Promise<readonly (string | null)[]>
}

type Behavior = 'deny' | 'ask' | 'audit' | 'allow'

interface Parsed extends GitHubRule {
  id: number
  text: string
  behavior: Behavior
  taskId: string | null
}

/** One thing a write does: a kind, for a merge into one branch, which only a merge names. */
interface Part {
  kind: GitHubKind
  branch?: string | null
}

const counted = (found: readonly Parsed[]) => {
  countRuleHits([...new Set(found.map((rule) => rule.id))])
}

async function rulesOf(taskId: string): Promise<Parsed[]> {
  const stored = [...(await permissionRules.list(null)), ...(await permissionRules.list(taskId))]
  return stored.flatMap((one) => {
    const parsed = githubRule(one.rule)
    return parsed === null || one.behavior === 'review'
      ? []
      : [{ ...parsed, id: one.id, text: one.rule, behavior: one.behavior, taskId: one.task_id }]
  })
}

/** What the write does, a merge once for each branch it goes into. */
const partsOf = (kinds: readonly GitHubKind[], branches: readonly (string | null)[]): Part[] =>
  kinds.flatMap((kind): Part[] =>
    kind === 'merge' && branches.length > 0 ? branches.map((branch) => ({ kind, branch })) : [{ kind }],
  )

/**
 * How the user's GitHub rules, global and the agent's own, decide a write: Deny over Ask over
 * Audit over Allow, as for every rule. One part of the write is enough for a Deny, Ask or Audit
 * rule to hold; only rules that cover every part let it run. While any rule that fits names a
 * branch and GitHub did not say which one the merge goes into, the merge asks. Null when no rule
 * decides.
 */
export async function githubVerdict(taskId: string, write: RuledWrite): Promise<RuleVerdict | null> {
  const { kinds, repo } = write
  const rules = await rulesOf(taskId)
  const fits = (rule: Parsed, kind: GitHubKind) => githubRuleCovers(rule, kind, repo)
  const branched = rules.find((rule) => rule.branch !== null && kinds.includes('merge') && fits(rule, 'merge'))
  const parts = partsOf(kinds, branched === undefined ? [] : await write.targets())
  const covers = (rule: Parsed, { kind, branch }: Part) =>
    fits(rule, kind) && (rule.branch === null || rule.branch === branch)
  const first = (behavior: Behavior) =>
    rules.find((rule) => rule.behavior === behavior && parts.some((part) => covers(rule, part)))

  const deny = first('deny')
  if (deny !== undefined) {
    counted([deny])
    return { behavior: 'deny', rule: deny.text }
  }
  if (branched !== undefined && parts.some((part) => part.kind === 'merge' && typeof part.branch !== 'string')) {
    counted([branched])
    return { behavior: 'unread', rule: branched.text }
  }
  const ask = first('ask')
  if (ask !== undefined) {
    counted([ask])
    return { behavior: 'ask', rule: ask.text }
  }
  return letBy(rules, parts, covers)
}

/** What Audit and Allow rules do with a write no other rule holds. */
function letBy(
  rules: readonly Parsed[],
  parts: readonly Part[],
  covers: (rule: Parsed, part: Part) => boolean,
): RuleVerdict | null {
  const lets = parts.map((part) =>
    (['audit', 'allow'] as const)
      .map((behavior) => rules.find((rule) => rule.behavior === behavior && covers(rule, part)))
      .find((rule) => rule !== undefined),
  )
  const found = lets.filter((rule) => rule !== undefined)
  const every = found.length > 0 && found.length === parts.length
  const audit = found.find((rule) => rule.behavior === 'audit')
  if (audit !== undefined) {
    counted(every ? found : [audit])
    const by = { text: audit.text, taskId: audit.taskId }
    return { behavior: 'audit', rule: audit.text, by, covers: every }
  }
  if (!every) {
    return null
  }
  counted(found)
  return { behavior: 'allow', rule: found[0]?.text ?? '' }
}
