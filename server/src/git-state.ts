import fs from 'node:fs'
import path from 'node:path'
import { REBUILDABLE_DIRS, type GitBadge } from '@seti/shared'
import { gitDirs, isRepoRoot } from './git-dirs.js'
import { agentGitWithin } from './git.js'
import { githubMergedPr, githubSlug, type MergedPrCheck } from './merged-prs.js'
import { within } from './owned-dirs.js'

const BADGE_TIMEOUT_MS = 3000
const BADGE_TTL_MS = 30_000
const BADGES_MAX = 2000
const SAFETY_TIMEOUT_MS = 10_000

const badges = new Map<string, { at: number; badge: GitBadge | null }>()

const AHEAD_BEHIND = /^# branch\.ab \+(\d+) -(\d+)$/

/** The badge `git status --porcelain=v2 --branch` gives: branch, changed files, ahead, behind. */
export function parseStatus(text: string): GitBadge {
  const badge: GitBadge = { branch: null, dirty: 0, ahead: null, behind: null }
  for (const line of text.split('\n')) {
    const counts = AHEAD_BEHIND.exec(line)
    if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length)
      badge.branch = head === '(detached)' ? null : head
    } else if (counts !== null) {
      badge.ahead = Number(counts[1])
      badge.behind = Number(counts[2])
    } else if (line !== '' && !line.startsWith('#')) {
      badge.dirty += 1
    }
  }
  return badge
}

/**
 * A repository's branch, changed files and distance from its upstream, cached briefly; null for a
 * folder that is not the top of a repository, or one git cannot read in time.
 */
export async function gitBadge(dir: string, at = Date.now()): Promise<GitBadge | null> {
  if (!isRepoRoot(dir)) {
    return null
  }
  const cached = badges.get(dir)
  if (cached !== undefined && at - cached.at < BADGE_TTL_MS) {
    return cached.badge
  }
  const badge = await agentGitWithin(BADGE_TIMEOUT_MS, dir, 'status', '--porcelain=v2', '--branch').then(
    parseStatus,
    () => null,
  )
  if (badges.size >= BADGES_MAX) {
    badges.clear()
  }
  badges.set(dir, { at, badge })
  return badge
}

const REPO_DEPTH = 3
const REPO_DIRS_MAX = 5000
const SKIPPED = new Set<string>(['.git', ...REBUILDABLE_DIRS])

/** The folders directly in `dir` a repository search enters, or null past `room` of them. */
function subfolders(dir: string, room: number): string[] | null {
  let handle: fs.Dir
  try {
    handle = fs.opendirSync(dir)
  } catch {
    return []
  }
  const found: string[] = []
  try {
    for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
      if (entry.isDirectory() && !SKIPPED.has(entry.name)) {
        found.push(path.join(dir, entry.name))
      }
      if (found.length > room) {
        return null
      }
    }
  } catch {
    return found
  } finally {
    handle.closeSync()
  }
  return found
}

/** The repositories at or a few levels below `dir`; null when it held too many folders to look. */
export function reposWithin(dir: string): string[] | null {
  const found: string[] = []
  const queue = [{ dir, depth: 0 }]
  let listed = 1
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (isRepoRoot(next.dir)) {
      found.push(next.dir)
    }
    if (next.depth >= REPO_DEPTH) {
      continue
    }
    const inside = subfolders(next.dir, REPO_DIRS_MAX - listed)
    if (inside === null) {
      return null
    }
    listed += inside.length
    const depth = next.depth + 1
    queue.push(...inside.map((sub) => ({ dir: sub, depth })))
  }
  return found
}

const gitIn = async (repo: string, ...args: string[]) => agentGitWithin(SAFETY_TIMEOUT_MS, repo, ...args)

const hasCommits = async (repo: string) =>
  gitIn(repo, 'rev-parse', '--verify', '--quiet', 'HEAD').then(
    () => true,
    () => false,
  )

const lines = (text: string) => text.split('\n').filter((line) => line !== '')

/** The tips of local branches and HEAD that hold commits no remote-tracking branch has. */
async function unpushedTips(repo: string): Promise<string[]> {
  const heads = lines(await gitIn(repo, 'for-each-ref', '--format=%(objectname)', 'refs/heads'))
  const tips = [...new Set([await gitIn(repo, 'rev-parse', 'HEAD'), ...heads])]
  const counts = await Promise.all(
    tips.map(async (tip) => gitIn(repo, 'rev-list', '--count', tip, '--not', '--remotes')),
  )
  return tips.filter((_tip, i) => counts[i] !== '0')
}

/** The GitHub repositories the repository's remotes name. */
async function remoteSlugs(repo: string): Promise<string[]> {
  const urls = await gitIn(repo, 'config', '--get-regexp', String.raw`^remote\..*\.url$`).catch(() => '')
  return [...new Set(lines(urls).flatMap((line) => githubSlug(line.split(' ').slice(1).join(' ')) ?? []))]
}

/** Whether a commit's whole tree is on a remote: the same tree there, or a merged pull request. */
async function savedOnRemote(repo: string, tip: string, merged: MergedPrCheck): Promise<boolean> {
  const tree = await gitIn(repo, 'rev-parse', `${tip}^{tree}`)
  const remoteTrees = await gitIn(repo, 'log', '--format=%T', '--max-count=20000', '--remotes', '--not', tip)
  return lines(remoteTrees).includes(tree) || merged(await remoteSlugs(repo), tip)
}

/** Linked worktrees of the repository that are on disk outside `dir`, which removing it breaks. */
async function worktreesOutside(repo: string, dir: string): Promise<string[]> {
  if (gitDirs(repo)?.linked !== false) {
    return []
  }
  const listed = lines(await gitIn(repo, 'worktree', 'list', '--porcelain'))
  return listed
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
    .filter((tree) => tree !== repo && !within(tree, dir) && fs.existsSync(tree))
}

/**
 * Why removing a repository loses work, or null. Uncommitted or untracked files, a stash and
 * commits on no remote keep it; a branch counts as pushed when its tree is on a remote or GitHub
 * lists a merged pull request holding its tip, as after a squash or rebase merge.
 */
export async function unsavedWork(repo: string, merged: MergedPrCheck = githubMergedPr): Promise<string | null> {
  try {
    if ((await gitIn(repo, 'status', '--porcelain', '--untracked-files=normal')) !== '') {
      return `${repo} has uncommitted changes`
    }
    if ((await gitIn(repo, 'stash', 'list')) !== '') {
      return `${repo} has stashed changes`
    }
    if (!(await hasCommits(repo))) {
      return null
    }
    const count = await gitIn(repo, 'rev-list', '--count', 'HEAD', '--branches', '--not', '--remotes')
    if (count === '0') {
      return null
    }
    const unpushed = `${repo} has ${count} commit(s) that are not pushed`
    if ((await gitIn(repo, 'remote')) === '') {
      return unpushed
    }
    for (const tip of await unpushedTips(repo)) {
      if (!(await savedOnRemote(repo, tip, merged))) {
        return unpushed
      }
    }
    return null
  } catch {
    return `git could not tell whether ${repo} holds unpushed work`
  }
}

/** Why a folder holds work removal would lose, in any repository a few levels down; else null. */
export async function folderUnsavedWork(dir: string, merged: MergedPrCheck = githubMergedPr): Promise<string | null> {
  const repos = reposWithin(dir)
  if (repos === null) {
    return 'it holds too many folders to check for unpushed work'
  }
  for (const repo of repos) {
    const outside = await worktreesOutside(repo, dir).catch(() => [`${repo}'s worktrees`])
    const reason =
      outside.length > 0 ? `${repo} has a worktree outside it at ${outside[0] ?? ''}` : await unsavedWork(repo, merged)
    if (reason !== null) {
      return reason
    }
  }
  return null
}
