import { isRecord, type EgressWrite } from '@seti/shared'
import type { GitHubAnswer, GitHubLookup } from './egress-github-get.js'
import { branchPath } from './egress-path.js'
import { DEFAULT_REF } from './egress-writes.js'

/** How long the proxy trusts what GitHub said of a branch. */
const TRUST_MS = 60_000
const MAX_KNOWN = 1000

/**
 * Branches GitHub said lately are base ones, by credential, repository and branch. Seti keeps no
 * other answer, so a branch that gains protection or auto-merge is held at its next push.
 */
const known = new Map<string, number>()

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
async function defaultOf(lookup: GitHubLookup, repo: string): Promise<string | null> {
  const info = json(await lookup.get(`/repos/${repo}`))
  const name = isRecord(info) ? info.default_branch : undefined
  return typeof name === 'string' && name !== '' ? name : null
}

/**
 * Whether an open pull request of the repository has the branch as its head and auto-merge on,
 * so a push to it merges once checks pass; null when GitHub gave no answer.
 */
async function autoMerging(lookup: GitHubLookup, repo: string, branch: string): Promise<boolean | null> {
  const owner = repo.split('/')[0] ?? ''
  const head = encodeURIComponent(`${owner}:${branch}`)
  const pulls = await lookup.get(`/repos/${repo}/pulls?state=open&per_page=30&head=${head}`)
  if (pulls instanceof Error || failed(pulls)) {
    return null
  }
  const list = json(pulls)
  return Array.isArray(list) && list.some((pr) => isRecord(pr) && isRecord(pr.auto_merge))
}

/**
 * Whether the branch is the default or protected, by branch protection or a ruleset that
 * gates its changes, or the head of a pull request set to auto-merge; null with no answer.
 * Rules the credential cannot read leave the default branch and the branch's protection flag.
 */
async function baseOf(lookup: GitHubLookup, repo: string, branch: string): Promise<boolean | null> {
  const fallback = await defaultOf(lookup, repo)
  if (fallback === null || fallback === branch) {
    return fallback === null ? null : true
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
      return true
    }
  }
  const merging = await autoMerging(lookup, repo, branch)
  if (merging !== false) {
    return merging
  }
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

async function trusted(lookup: GitHubLookup, repo: string, branch: string, now: number): Promise<boolean> {
  const key = `${lookup.key}\0${repo.toLowerCase()}\0${branch}`
  if ((known.get(key) ?? 0) > now) {
    return true
  }
  const base = await baseOf(lookup, repo, branch)
  if (base !== true) {
    return base === null
  }
  if (known.size >= MAX_KNOWN) {
    known.clear()
  }
  known.set(key, now + TRUST_MS)
  return true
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
    branches.map(async (branch) => ({ branch, base: await trusted(lookup, repo, branch, now) })),
  )
  return { ...named, bases }
}
