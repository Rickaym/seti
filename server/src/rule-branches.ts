import { githubRule, type RuleBranch } from '@seti/shared'
import { repos } from './db.js'
import { branchPath } from './egress-path.js'
import { gh } from './github.js'
import { createLimiter } from './pollers/scheduler.js'
import { cache } from './redis.js'
import { linkedRepos } from './store/prs.js'

/** The most repositories one rule is checked in, and how many gh calls run at once. */
const REPOS_MAX = 60
const CALLS = 4
const ANSWER_S = 60
const WAIT_MS = 10_000

/** Whether the repository has the branch, as the host's gh reads it; null when it cannot tell. */
async function hasBranch(repo: string, branch: string): Promise<boolean | null> {
  try {
    return await cache.remember(`gh:has-branch:${repo}:${branch}`, ANSWER_S, async () => {
      try {
        const args = ['api', `repos/${repo}/branches/${branchPath(branch)}`, '--jq', '.name']
        return (await gh(args, { timeoutMs: WAIT_MS })).trim() === branch
      } catch (e) {
        if (e instanceof Error && /Branch not found/i.test(e.message)) {
          return false
        }
        throw e
      }
    })
  } catch {
    return null
  }
}

/** The repositories Seti knows that the scope names: the one itself, or those of its owner. */
async function reposIn(scope: string): Promise<string[]> {
  if (!scope.endsWith('/*')) {
    return [scope]
  }
  const known = [...(await repos.list()).map((repo) => repo.slug), ...(await linkedRepos())]
  const slugs = new Set(known.map((slug) => slug.toLowerCase()))
  return [...slugs].filter((slug) => slug.startsWith(scope.slice(0, -1)))
}

/** Whether some repository has the branch, looking no further once one does; null when unknown. */
async function anyHas(known: readonly string[], branch: string): Promise<boolean | null> {
  const limit = createLimiter(CALLS)
  let has = false
  const found = await Promise.all(
    known.slice(0, REPOS_MAX).map(async (repo) =>
      limit(async () => {
        const one = has ? null : await hasBranch(repo, branch)
        has ||= one === true
        return one
      }),
    ),
  )
  if (found.includes(true)) {
    return true
  }
  return known.length <= REPOS_MAX && found.includes(false) ? false : null
}

/**
 * The merge rules whose branch no repository Seti can read in their scope has, such as a
 * misspelled one, which would never match. A rule Seti cannot check gets no entry.
 */
export async function missingBranches(rules: readonly string[]): Promise<RuleBranch[]> {
  const checked = rules.map(async (text): Promise<RuleBranch[]> => {
    const { scope = null, branch = null } = githubRule(text) ?? {}
    if (scope === null || branch === null) {
      return []
    }
    return (await anyHas(await reposIn(scope), branch)) === false ? [{ rule: text, scope, branch }] : []
  })
  return (await Promise.all(checked)).flat()
}
