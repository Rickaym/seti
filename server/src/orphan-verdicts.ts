import fs from 'node:fs'
import path from 'node:path'
import { BackgroundMemo, JobLane } from './background-memo.js'
import { busyReason } from './busy-dirs.js'
import { lastChange } from './folder-scans.js'
import { gitDirs } from './git-dirs.js'
import { folderUnsavedWork, reposIn } from './git-state.js'
import { githubMergedPr } from './merged-prs.js'
import type { CachedWorkCheck } from './storage-orphans.js'

/** The listing checks an orphan for unsaved work again this long after its last check. */
const VERDICT_TTL_MS = 2 * 60_000
/** A removal trusts a clean verdict this young when nothing it stamped has changed since. */
export const VERDICT_REUSE_MS = 5 * 60_000
/** Orphans checked for unsaved work at once, apart from plans, so removal never waits on them. */
const CHECKS_PARALLEL = 4

/** An orphan's check: why it stays, the repositories in it, and how they looked before git ran. */
interface Verdict {
  reason: string | null
  repos: readonly string[]
  /** Null when the check did not reach git, so the verdict can never be reused. */
  stamp: string | null
  at: number
}

const statText = (file: string) => {
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  return stat === undefined ? '-' : `${String(stat.mtimeMs)}:${String(stat.size)}`
}

const readText = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch {
    return '-'
  }
}

/** HEAD and the commit it names, and the index, reflog, branches, packed refs and stash as stats. */
function repoStamp(repo: string): string {
  const dirs = gitDirs(repo)
  if (dirs === null) {
    return 'gone'
  }
  const head = readText(path.join(dirs.own, 'HEAD'))
  const tip = head.startsWith('ref: ') ? readText(path.join(dirs.common, head.slice('ref: '.length))) : ''
  const own = ['index', path.join('logs', 'HEAD')].map((file) => statText(path.join(dirs.own, file)))
  const common = ['packed-refs', path.join('refs', 'heads'), path.join('refs', 'stash')].map((file) =>
    statText(path.join(dirs.common, file)),
  )
  return [head, tip, ...own, ...common].join('|')
}

/** What a removal compares with a verdict: the folder's last change and each repository's state. */
export function workStamp(dir: string, repos: readonly string[]): string {
  return [String(lastChange(dir)), ...repos.map(repoStamp)].join('\n')
}

/** Searches `dir` for repositories, stamps them, then asks git whether any holds unsaved work. */
async function unsavedCheck(dir: string): Promise<Verdict> {
  const at = Date.now()
  const repos = await reposIn(dir)
  const stamp = repos === null ? null : workStamp(dir, repos)
  return { reason: await folderUnsavedWork(dir, githubMergedPr, repos), repos: repos ?? [], stamp, at }
}

/** A process working in the folder, or work git has not saved in a repository in it. */
async function workCheck(dir: string): Promise<Verdict> {
  const busy = await busyReason(dir)
  return busy === null ? unsavedCheck(dir) : { reason: busy, repos: [], stamp: null, at: Date.now() }
}

const verdicts = new BackgroundMemo<Verdict>('work', VERDICT_TTL_MS, new JobLane(CHECKS_PARALLEL))

/** The listing's check: the last verdict, each one worked out again in the background as it ages. */
export const cachedWork: CachedWorkCheck = async (dir) =>
  Promise.resolve(verdicts.get(dir, async () => workCheck(dir))?.reason)

/**
 * Why removing `dir` now loses unsaved work, or null. A clean verdict younger than
 * VERDICT_REUSE_MS is trusted when the folder and every repository in it stamp as they did before
 * git ran; anything else asks git again.
 */
export async function unsavedBeforeRemoval(
  dir: string,
  at = Date.now(),
): Promise<{ reason: string | null; reused: boolean }> {
  const last = verdicts.peek(dir)
  const reusable =
    last !== null &&
    last.reason === null &&
    last.stamp !== null &&
    at - last.at <= VERDICT_REUSE_MS &&
    workStamp(dir, last.repos) === last.stamp
  return reusable ? { reason: null, reused: true } : { reason: (await unsavedCheck(dir)).reason, reused: false }
}
