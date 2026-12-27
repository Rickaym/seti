import { REQUEST_PR_STATES } from '@seti/shared'
import { z } from 'zod'
import type { GitHubLookup } from './egress-github-get.js'
import { branchPath } from './egress-path.js'
import { gh, viewerLogin } from './github.js'
import { cache } from './redis.js'

const HOUR_S = 60 * 60

/** Whether gh failed because GitHub answered that the thing does not exist. */
const notFound = (e: unknown) => e instanceof Error && /HTTP 404|Not Found/i.test(e.message)

/** A repository's default branch as the host's gh reads it, cached an hour; null when it cannot. */
async function defaultBranch(repo: string): Promise<string | null> {
  try {
    const name = await cache.remember(`gh:default:${repo.toLowerCase()}`, HOUR_S, async () =>
      (await gh(['api', `repos/${repo}`, '--jq', '.default_branch'])).trim(),
    )
    return name === '' ? null : name
  } catch {
    return null
  }
}

/** A repository's default branch as GitHub has it now, never from a cache; null when it cannot. */
export async function defaultBranchNow(repo: string): Promise<string | null> {
  try {
    const args = ['api', `repos/${repo}`, '--jq', '.default_branch']
    const name = (await gh(args, { timeoutMs: PULL_WAIT_MS })).trim()
    return name === '' ? null : name
  } catch {
    return null
  }
}

/** How long Seti trusts what GitHub said about a branch's protection. */
const PROTECTION_S = 10 * 60

/**
 * Whether a branch is the repository's default or a protected one, which an update merges into;
 * true when Seti cannot tell. A branch GitHub does not have yet is neither.
 */
export async function baseBranch(repo: string, branch: string): Promise<boolean> {
  const fallback = await defaultBranch(repo)
  if (fallback === null || fallback === branch) {
    return true
  }
  try {
    const key = `gh:protected:${repo.toLowerCase()}:${branch}`
    const flag = await cache.remember(key, PROTECTION_S, async () =>
      (await gh(['api', `repos/${repo}/branches/${branchPath(branch)}`, '--jq', '.protected'])).trim(),
    )
    return flag !== 'false'
  } catch (e) {
    return !notFound(e)
  }
}

/** The `owner/repo` GitHub gives a repository id, cached an hour; null when Seti cannot read it. */
export async function repoOfId(id: string): Promise<string | null> {
  try {
    const name = await cache.remember(`gh:repo-id:${id}`, HOUR_S, async () =>
      (await gh(['api', `repositories/${id}`, '--jq', '.full_name'])).trim(),
    )
    return /^[\w.-]+\/[\w.-]+$/.test(name) ? name : null
  } catch {
    return null
  }
}

/** How long Seti waits for GitHub to say which branch a pull request merges into. */
const PULL_WAIT_MS = 10_000

/** How long Seti waits for GitHub to say whether branch rules let a merge through. */
const BLOCKED_WAIT_MS = 10_000

/** The merge states in which GitHub's branch rules let a merge through without an admin. */
const CLEAR = new Set(['CLEAN', 'HAS_HOOKS', 'UNSTABLE', 'BEHIND'])

/**
 * Whether a merge of the PR now passes branch rules only as an admin: GitHub says they block it,
 * or does not say in time that they let it through (`UNKNOWN` while it computes, an error, a gh
 * that runs too long and is stopped).
 */
export async function mergeBlocked(repo: string, number: number): Promise<boolean> {
  try {
    const args = ['pr', 'view', String(number), '-R', repo, '--json', 'mergeStateStatus', '--jq', '.mergeStateStatus']
    return !CLEAR.has((await gh(args, { timeoutMs: BLOCKED_WAIT_MS })).trim())
  } catch {
    return true
  }
}

const PULL_JQ = '{title, state: (if .merged then "merged" else .state end), base: .base.ref}'

const pullNowSchema = z.object({ title: z.string(), state: z.enum(REQUEST_PR_STATES), base: z.string().min(1) })

/** A pull request as GitHub has it at this moment: its title, state and the branch it merges into. */
export type PullNow = z.infer<typeof pullNowSchema>

/** Reads a pull request from GitHub, never from a cache; null when GitHub does not say in time. */
export async function pullNow(repo: string, number: number): Promise<PullNow | null> {
  try {
    const path = `repos/${repo}/pulls/${String(number)}`
    return pullNowSchema.parse(JSON.parse(await gh(['api', path, '--jq', PULL_JQ], { timeoutMs: PULL_WAIT_MS })))
  } catch {
    return null
  }
}

/** GETs from GitHub's API as the host's gh reads it; any failure is one, never a cached answer. */
export const hostLookup: GitHubLookup = {
  key: 'host',
  get: async (path) => {
    try {
      const said = await gh(['api', path.replace(/^\//, '')], { timeoutMs: PULL_WAIT_MS })
      return { status: 200, body: Buffer.from(said) }
    } catch (e) {
      return e instanceof Error ? e : new Error('GitHub gave no answer')
    }
  },
}

/** Whether an open pull request merges into the branch; true when Seti cannot tell. */
export async function pullsInto(repo: string, branch: string): Promise<boolean> {
  try {
    const path = `repos/${repo}/pulls?state=open&per_page=1&base=${encodeURIComponent(branch)}`
    return (await gh(['api', path, '--jq', 'length'], { timeoutMs: PULL_WAIT_MS })).trim() !== '0'
  } catch {
    return true
  }
}

const NODE_QUERY = 'query($id: ID!) { node(id: $id) { ... on PullRequest { number repository { nameWithOwner } } } }'

/** The repository and number of a pull request GraphQL names by node id, or null. */
export async function pullOfNode(node: string): Promise<{ repo: string; number: number } | null> {
  try {
    const line = await cache.remember(`gh:pr-node:${node}`, HOUR_S, async () =>
      (
        await gh([
          'api',
          'graphql',
          '-f',
          `query=${NODE_QUERY}`,
          '-f',
          `id=${node}`,
          '--jq',
          '"\\(.data.node.repository.nameWithOwner) \\(.data.node.number)"',
        ])
      ).trim(),
    )
    const [repo = '', number = ''] = line.split(' ')
    return /^[\w.-]+\/[\w.-]+$/.test(repo) && /^\d+$/.test(number) ? { repo, number: Number(number) } : null
  } catch {
    return null
  }
}

/**
 * Why deleting a branch asks: it is the default, it is protected, or someone else has an open PR
 * from it; null when it is a plain feature branch. When Seti cannot read it, it asks.
 */
export async function branchRisk(repo: string, branch: string): Promise<string | null> {
  const fallback = await defaultBranch(repo)
  if (fallback === null) {
    return 'a branch Seti could not read'
  }
  if (fallback === branch) {
    return 'the default branch'
  }
  try {
    if ((await gh(['api', `repos/${repo}/branches/${branchPath(branch)}`, '--jq', '.protected'])).trim() === 'true') {
      return 'a protected branch'
    }
    const authors = await gh([
      'pr',
      'list',
      '-R',
      repo,
      '--head',
      branch,
      '--state',
      'open',
      '--json',
      'author',
      '--jq',
      '.[].author.login',
    ])
    const me = (await viewerLogin()).toLowerCase()
    const other = authors.split('\n').find((login) => login.trim() !== '' && login.trim().toLowerCase() !== me)
    return other === undefined ? null : `with an open PR by ${other.trim()}`
  } catch (e) {
    return notFound(e) ? null : 'a branch Seti could not read'
  }
}

/** Whether a release uses the tag; true when Seti cannot tell, so deleting it asks. */
export async function tagReleased(repo: string, tag: string): Promise<boolean> {
  try {
    await gh(['api', `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, '--jq', '.id'])
    return true
  } catch (e) {
    return !notFound(e)
  }
}
