import { isRecord, type EgressWrite } from '@seti/shared'
import type { GitHubAnswer, GitHubLookup } from './egress-github-get.js'
import { branchPath } from './egress-path.js'
import { DEFAULT_REF } from './egress-writes.js'

/** How long the proxy trusts that a branch is a base one, and that it is not. */
const BASE_MS = 60_000
const PLAIN_MS = 20_000
const MAX_KNOWN = 1000

/**
 * What GitHub says a branch is: a base one itself (the default or a protected one), the head of a
 * pull request set to auto-merge, which a push merges into another branch, or a plain one.
 */
type BranchIs = 'base' | 'auto' | 'plain'

/**
 * What GitHub said lately of branches, by credential, repository and branch, until when. A
 * merge or destructive change the credential's write makes forgets its plain answers.
 */
const known = new Map<string, { is: BranchIs; until: number }>()

/**
 * Forgets the credential's answers that branches are plain ones, once one of its writes merged or
 * changed protection, so a branch that gained auto-merge or protection is held at its next push.
 */
export function forgetPlain(key: string): void {
  for (const [entry, answer] of known) {
    if (entry.startsWith(`${key}\0`) && answer.is === 'plain') {
      known.delete(entry)
    }
  }
}

/**
 * Ruleset rules that leave a branch's changes ungated: they shape commits, names and files, or
 * guard deletes and force pushes. Any other rule, one Seti does not know included, protects it.
 */
const UNGATED = new Set([
  'creation',
  'deletion',
  'non_fast_forward',
  'required_linear_history',
  'required_signatures',
  'commit_message_pattern',
  'commit_author_email_pattern',
  'committer_email_pattern',
  'branch_name_pattern',
  'tag_name_pattern',
  'file_path_restriction',
  'max_file_path_length',
  'file_extension_restriction',
  'max_file_size',
])

const REPO = /^[\w.-]+\/[\w.-]+$/

/** The JSON of a 200 answer; null for any other. */
function json(answer: GitHubAnswer): unknown {
  if (answer instanceof Error || answer.status !== 200) {
    return null
  }
  try {
    return JSON.parse(answer.body.toString('utf8'))
  } catch {
    return null
  }
}

/** Whether GitHub gave no real answer: none in time, a server error or a rate limit. */
const failed = (answer: GitHubAnswer): boolean =>
  answer instanceof Error ||
  answer.status >= 500 ||
  answer.status === 429 ||
  (answer.status === 403 && /rate limit/i.test(answer.body.toString('utf8')))

/** The repository's default branch as the credential reads it; null when it cannot. */
async function defaultOf(lookup: GitHubLookup, repo: string): Promise<{ name: string; parent: string | null } | null> {
  const info = json(await lookup.get(`/repos/${repo}`))
  const name = isRecord(info) ? info.default_branch : undefined
  const parent = isRecord(info) && isRecord(info.parent) ? info.parent.full_name : undefined
  if (typeof name !== 'string' || name === '') {
    return null
  }
  return { name, parent: typeof parent === 'string' && REPO.test(parent) ? parent : null }
}

/**
 * Whether an open pull request of the repository `at` has the branch of `repo` as its head and
 * auto-merge on, so a push to it merges once checks pass; null when GitHub gave no answer.
 */
async function autoMerging(lookup: GitHubLookup, at: string, repo: string, branch: string): Promise<boolean | null> {
  const owner = repo.split('/')[0] ?? ''
  const head = encodeURIComponent(`${owner}:${branch}`)
  const pulls = await lookup.get(`/repos/${at}/pulls?state=open&per_page=30&head=${head}`)
  if (pulls instanceof Error || failed(pulls)) {
    return null
  }
  const list = json(pulls)
  return Array.isArray(list) && list.some((pr) => isRecord(pr) && isRecord(pr.auto_merge))
}

/** Whether a PR with auto-merge on takes the branch, in the repository or the one it forks. */
async function mergesOnPush(lookup: GitHubLookup, repo: string, branch: string, parent: string | null) {
  const own = await autoMerging(lookup, repo, repo, branch)
  return own !== false || parent === null ? own : autoMerging(lookup, parent, repo, branch)
}

/**
 * Whether a change of the branch merges on by itself, since it is the head of an open pull
 * request set to auto-merge; true too when GitHub gave no answer.
 */
export async function mergesOn(lookup: GitHubLookup, repo: string, branch: string): Promise<boolean> {
  const info = await defaultOf(lookup, repo)
  return info === null || (await mergesOnPush(lookup, repo, branch, info.parent)) !== false
}

/** Whether a ruleset the credential can read gates the branch's changes; null with no answer. */
async function ruled(lookup: GitHubLookup, repo: string, branch: string): Promise<boolean | null> {
  const rules = await lookup.get(`/repos/${repo}/rules/branches/${branchPath(branch)}`)
  if (failed(rules)) {
    return null
  }
  if (rules instanceof Error || rules.status !== 200) {
    return false
  }
  const list = json(rules)
  return Array.isArray(list) ? list.some((rule) => !isRecord(rule) || !UNGATED.has(String(rule.type))) : null
}

/**
 * What the branch is: a base one when it is the default or protected, by branch protection or a
 * ruleset that gates its changes; null with no answer. Rules the credential cannot read leave the
 * default branch and the branch's protection flag.
 */
async function baseOf(lookup: GitHubLookup, repo: string, branch: string): Promise<BranchIs | null> {
  const fallback = await defaultOf(lookup, repo)
  if (fallback === null || fallback.name === branch) {
    return fallback === null ? null : 'base'
  }
  const one = await lookup.get(`/repos/${repo}/branches/${branchPath(branch)}`)
  if (one instanceof Error || failed(one)) {
    return null
  }
  if (one.status !== 404) {
    const flag = json(one)
    if (!isRecord(flag)) {
      return null
    }
    if (flag.protected !== false) {
      return 'base'
    }
  }
  const merging = await mergesOnPush(lookup, repo, branch, fallback.parent)
  if (merging !== false) {
    return merging === null ? null : 'auto'
  }
  const gated = await ruled(lookup, repo, branch)
  if (gated === null) {
    return null
  }
  return gated ? 'base' : 'plain'
}

/** What the branch is, from a recent answer or a new one; null when GitHub gives none. */
async function trusted(lookup: GitHubLookup, repo: string, branch: string, now: number): Promise<BranchIs | null> {
  const key = `${lookup.key}\0${repo.toLowerCase()}\0${branch}`
  const kept = known.get(key)
  if (kept !== undefined && kept.until > now) {
    return kept.is
  }
  const is = await baseOf(lookup, repo, branch)
  if (is === null) {
    return null
  }
  if (known.size >= MAX_KNOWN) {
    known.clear()
  }
  known.set(key, { is, until: now + (is === 'plain' ? PLAIN_MS : BASE_MS) })
  return is
}

/** The repository a path names by id, as the credential reads it; null when it cannot. */
async function repoOfId(lookup: GitHubLookup, id: string): Promise<string | null> {
  const info = json(await lookup.get(`/repositories/${id}`))
  const name = isRecord(info) ? info.full_name : undefined
  return typeof name === 'string' && REPO.test(name) ? name : null
}

/**
 * The write with what GitHub tells its own credential: the name of a repository its path gives
 * by id, and whether each branch it updates is a base one (true where GitHub gave no answer).
 */
export async function withBranchFacts(
  write: EgressWrite,
  lookup: GitHubLookup | undefined,
  now = Date.now(),
): Promise<EgressWrite> {
  if (lookup === undefined || write.repo === null) {
    return write
  }
  const id = /^repository (\d+)$/.exec(write.repo)?.[1]
  const repo = id === undefined ? write.repo : await repoOfId(lookup, id)
  if (repo === null || !REPO.test(repo)) {
    return write
  }
  const named = { ...write, repo }
  const refs = named.refs.filter((ref) => !ref.startsWith('tag ') && !ref.startsWith('delete ') && ref !== DEFAULT_REF)
  const branches = [...new Set(refs)]
  if (branches.length === 0) {
    return named
  }
  const bases = await Promise.all(
    branches.map(async (branch) => {
      const is = await trusted(lookup, repo, branch, now)
      return { branch, base: is !== 'plain', ...(is === 'base' ? { own: true } : {}) }
    }),
  )
  return { ...named, bases }
}
