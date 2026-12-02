import { gh } from './github.js'

/** What GitHub says of a commit: whether a pull request that holds it was merged. */
export type MergedPrCheck = (slugs: readonly string[], sha: string) => Promise<boolean>

const NOT_MERGED_TTL_MS = 10 * 60_000
const CACHE_MAX = 5000
const GITHUB_REMOTE =
  /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/

/** The `owner/repo` a remote URL names on GitHub, or null for any other remote. */
export function githubSlug(url: string): string | null {
  const match = GITHUB_REMOTE.exec(url.trim())
  return match?.[1] === undefined || match[2] === undefined ? null : `${match[1]}/${match[2]}`
}

const answers = new Map<string, { at: number; merged: boolean }>()

async function askGithub(slug: string, sha: string): Promise<boolean> {
  const key = `${slug}@${sha}`
  const known = answers.get(key)
  if (known !== undefined && (known.merged || Date.now() - known.at < NOT_MERGED_TTL_MS)) {
    return known.merged
  }
  const count = await gh([
    'api',
    `repos/${slug}/commits/${sha}/pulls`,
    '--jq',
    '[.[] | select(.merged_at != null)] | length',
  ])
  const merged = Number(count.trim()) > 0
  if (answers.size >= CACHE_MAX) {
    answers.clear()
  }
  answers.set(key, { at: Date.now(), merged })
  return merged
}

/**
 * Whether GitHub lists a merged pull request holding the commit in one of the repositories; a
 * squash or rebase merge counts. False when it lists none or cannot be asked.
 */
export const githubMergedPr: MergedPrCheck = async (slugs, sha) => {
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    return false
  }
  for (const slug of slugs) {
    if (await askGithub(slug, sha).catch(() => false)) {
      return true
    }
  }
  return false
}
