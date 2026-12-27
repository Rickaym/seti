import { EGRESS_DANGERS, type EgressDanger } from './egress-write.js'

/** Ordinary GitHub operations a `GitHub(...)` rule names, which `GitHub(*)` covers. */
export const GITHUB_KINDS = [
  'comment',
  'pr',
  'review',
  'issue',
  'label',
  'rerun',
  'workflow',
  'release',
  'push',
  'write',
] as const
export type GitHubOrdinary = (typeof GITHUB_KINDS)[number]

/** Every kind a GitHub write has: ordinary, a merge, or a destructive change. */
export type GitHubKind = GitHubOrdinary | 'merge' | EgressDanger

/** A rule on GitHub writes from any process: one kind, or every ordinary kind, at a scope. */
export interface GitHubRule {
  kind: GitHubKind | '*'
  /** `owner/repo`, `owner/*`, or null for every repository. */
  scope: string | null
  /** The branch a merge rule names, which the merge goes into; null for every branch. */
  branch: string | null
}

const KINDS = new Set<string>([...GITHUB_KINDS, 'merge', ...EGRESS_DANGERS, '*'])
const RULE = /^GitHub\(([\w*-]+)(?::\s*([\w.-]+\/(?:[\w.-]+|\*))(?:@([^\s,~^:?*[\\()]+))?)?\)$/

/** The GitHub rule a rule's text names, or null for any other rule. */
export function githubRule(text: string): GitHubRule | null {
  const match = RULE.exec(text)
  const kind = match?.[1]
  const branch = match?.[3]?.replace(/^refs\/heads\//, '') ?? null
  if (
    match === null ||
    kind === undefined ||
    !KINDS.has(kind) ||
    (branch !== null && kind !== 'merge') ||
    branch === ''
  ) {
    return null
  }
  return { kind: kind as GitHubRule['kind'], scope: match[2]?.toLowerCase() ?? null, branch }
}

/** A rule's text for a kind at a scope: `GitHub(comment: acme/web)`. */
export const githubRuleText = (kind: GitHubKind | '*', scope: string | null) =>
  scope === null ? `GitHub(${kind})` : `GitHub(${kind}: ${scope})`

/** Whether a rule only Seti reads, never handed to a runtime: `PushTo` and `GitHub` rules. */
export const setiOnlyRule = (text: string) => text.startsWith('PushTo(') || text.startsWith('GitHub(')

export const GITHUB_HINT =
  'GitHub takes one kind and an optional repository, such as GitHub(comment) or GitHub(pr: acme/*); a merge may name a branch, such as GitHub(merge: acme/web@main)'

/** A rule may name GitHub only as a kind it knows, at a repository or owner scope. */
export const githubRuleFits = (rule: string) => !rule.startsWith('GitHub') || githubRule(rule) !== null

const ORDINARY = new Set<string>(GITHUB_KINDS)

/**
 * Whether a rule covers a write of this kind to this repository, whatever branch the rule names;
 * `*` covers ordinary kinds only.
 */
export function githubRuleCovers(
  rule: Pick<GitHubRule, 'kind' | 'scope'>,
  kind: GitHubKind,
  repo: string | null,
): boolean {
  const kindFits = rule.kind === kind || (rule.kind === '*' && ORDINARY.has(kind))
  if (!kindFits || rule.scope === null) {
    return kindFits
  }
  const [owner, name] = rule.scope.split('/')
  const [repoOwner, repoName] = (repo ?? '').toLowerCase().split('/')
  return repo !== null && owner === repoOwner && (name === '*' || name === repoName)
}

const NOUNS: Readonly<Record<GitHubKind | '*', string>> = {
  '*': 'GitHub writes',
  comment: 'comments',
  pr: 'pull request changes',
  review: 'reviews',
  issue: 'issue changes',
  label: 'label and assignee changes',
  rerun: 'reruns of workflow runs',
  workflow: 'workflow runs',
  release: 'release drafts',
  push: 'pushes',
  write: 'other GitHub writes',
  merge: 'merges',
  repo_delete: 'repository deletes',
  branch_delete: 'deletes of shared branches',
  tag_delete: 'deletes of released tags',
  protection: 'branch protection changes',
  visibility: 'visibility changes',
  access: 'access changes',
  release_publish: 'published releases',
  release_delete: 'release and package deletes',
  package_delete: 'package deletes',
  secret: 'secret changes',
  variable: 'Actions variable changes',
  deploy_key: 'deploy key changes',
  webhook: 'webhook changes',
}

/** A GitHub rule in words: "Always allow comments on acme/web"; null for any other rule. */
export function githubRuleWords(behavior: string, text: string): string | null {
  const rule = githubRule(text)
  if (rule === null) {
    return null
  }
  const verbs = {
    allow: 'Always allow',
    audit: 'Always run and save',
    ask: 'Always ask before',
    deny: 'Never allow',
  }
  const verb = Object.entries(verbs).find(([name]) => name === behavior)?.[1] ?? 'Rule on'
  const into = rule.branch === null ? '' : `into ${rule.branch} `
  const where = rule.scope === null ? 'on every repository' : `${into}on ${rule.scope}`
  const except = rule.kind === '*' ? ', except merges and destructive changes' : ''
  return `${verb} ${NOUNS[rule.kind]} ${where}${except}`
}
