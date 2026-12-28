import { githubRule, githubRuleCovers, type GitHubKind, type GitHubRule } from '@seti/shared'
import type { AuditedBy } from './audited-calls.js'
import { countRuleHits } from './rule-hits.js'
import { permissionRules } from './store/permissions.js'

/** What the user's `GitHub(...)` rules say of a write, with the rule that says it. */
export type RuleVerdict =
  | { behavior: 'allow' | 'ask' | 'deny'; rule: string }
  /** A rule names the merge's branch, which GitHub did not say, so the merge asks. */
  | { behavior: 'unread'; rule: string }
  /** A rule names a branch, and the write may change which one a pull request merges into. */
  | { behavior: 'moves'; rule: string }
  /** An Ask or Deny rule names a repository, which GitHub did not say, so the merge asks. */
  | { behavior: 'unplaced'; rule: string }
  /**
   * Once saved the write runs, by the rules when they cover all of it, else by what else may;
   * `branched` when a rule that names a branch was read against what GitHub said.
   */
  | { behavior: 'audit'; rule: string; by: AuditedBy; covers: boolean; branched: boolean }

/**
 * A write as the rules read it: `targets` says which branches a merge goes into, null if unknown,
 * and `moves` whether it may change which branch a pull request merges into.
 */
export interface RuledWrite {
  kinds: readonly GitHubKind[]
  repo: string | null
  targets: () => Promise<readonly (string | null)[]>
  moves: () => Promise<boolean>
}

const HOLDS = new Set<Behavior>(['ask', 'deny'])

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
 * rule to hold; only rules that cover every part let it run. What GitHub did not say, or a write
 * that would change it, asks while a rule depends on it. Null when no rule decides.
 */
export async function githubVerdict(taskId: string, write: RuledWrite): Promise<RuleVerdict | null> {
  const { kinds, repo } = write
  const rules = await rulesOf(taskId)
  const fits = (rule: Parsed, kind: GitHubKind) => githubRuleCovers(rule, kind, repo)
  const naming = rules.find((rule) => rule.branch !== null && (repo === null || fits(rule, 'merge')))
  const merges = kinds.includes('merge')
  const parts = partsOf(kinds, naming === undefined || !merges ? [] : await write.targets())
  const covers = (rule: Parsed, { kind, branch }: Part) =>
    fits(rule, kind) && (rule.branch === null || rule.branch === branch)
  const first = (behavior: Behavior) =>
    rules.find((rule) => rule.behavior === behavior && parts.some((part) => covers(rule, part)))

  const deny = first('deny')
  if (deny !== undefined) {
    counted([deny])
    return { behavior: 'deny', rule: deny.text }
  }
  const unsure = await unsureOf(write, { rules, naming, parts })
  if (unsure !== null) {
    return unsure
  }
  const ask = first('ask')
  if (ask !== undefined) {
    counted([ask])
    return { behavior: 'ask', rule: ask.text }
  }
  const lets = letBy(rules, parts, covers)
  return lets?.behavior === 'audit' ? { ...lets, branched: merges && naming !== undefined } : lets
}

/** The rule a write asks for since Seti cannot tell whether it holds the write; null for none. */
async function unsureOf(
  write: RuledWrite,
  { rules, naming, parts }: { rules: readonly Parsed[]; naming: Parsed | undefined; parts: readonly Part[] },
): Promise<RuleVerdict | null> {
  const asks = (behavior: 'unread' | 'moves' | 'unplaced', rule: Parsed): RuleVerdict => {
    counted([rule])
    return { behavior, rule: rule.text }
  }
  const merges = write.kinds.includes('merge')
  const scoped = rules.find(({ kind, scope, behavior }) => kind === 'merge' && scope !== null && HOLDS.has(behavior))
  if (merges && write.repo === null && scoped !== undefined) {
    return asks('unplaced', scoped)
  }
  if (naming === undefined) {
    return null
  }
  if (merges && parts.some((part) => part.kind === 'merge' && typeof part.branch !== 'string')) {
    return asks('unread', naming)
  }
  return (await write.moves()) ? asks('moves', naming) : null
}

type LetVerdict = { behavior: 'allow'; rule: string } | Omit<Extract<RuleVerdict, { behavior: 'audit' }>, 'branched'>

/** What Audit and Allow rules do with a write no other rule holds. */
function letBy(
  rules: readonly Parsed[],
  parts: readonly Part[],
  covers: (rule: Parsed, part: Part) => boolean,
): LetVerdict | null {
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
