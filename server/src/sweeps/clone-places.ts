import path from 'node:path'
import type { Task } from '@seti/shared'
import { agentPaths } from '../agent-paths.js'
import { rootWorkFolder } from '../agent-root.js'
import { tasks } from '../db.js'
import type { ReposFound } from '../folder-scans.js'
import { remoteSlugs, reposIn } from '../git-state.js'
import { agentGitWithin } from '../git.js'
import { githubSlug } from '../merged-prs.js'
import type { NestedIn } from '../owned-dirs.js'
import { within } from '../path-within.js'
import { midMoveReason } from '../root-move-guard.js'
import { moveGraceEnds } from '../root-tmp.js'
import { agentFolders } from '../storage-folders.js'
import { findOrphans, scanRoots } from '../storage-orphans.js'
import { storageWorker } from '../storage-worker.js'
import { nightlyCleanOff } from '../store/storage.js'
import { taskLocation } from '../store/task-location.js'
import { clonesByTask } from '../work-clones.js'
import type { Checkout } from './clone-judge.js'
import type { CloneHead } from './clone-prs.js'
import { sweepJob } from './uses.js'

const GIT_TIMEOUT_MS = 10_000
const BORN_TIMEOUT_MS = 60_000
/** How long the search of each entry of an agent's work folder and /tmp may run. */
const EACH_TIMEOUT_MS = 5 * 60_000
/** The branches that count as a repository's default when its clone records no `origin/HEAD`. */
const USUAL_DEFAULTS = ['main', 'master']

/** The agent folders clones are looked for in: root, work folder, clones, worktrees, sandbox. */
const AGENT_KINDS = new Set(['root', 'scratch', 'clone', 'worktree', 'sandbox'])
/** The roots whose orphans are looked into: the work root and Seti's worktrees. */
const ORPHAN_ROOTS = new Set(['scratch', 'worktrees'])

/** The folders of an agent's root the clone sweep leaves alone: its files and secrets. */
const ROOT_KEPT = ['files', 'secrets']

/** A folder the sweep looks for clones in, and the agent that owns it, if any. */
export interface SweepBase {
  inside: NestedIn
  owner: Task | null
}

/** A repository the sweep found, in the folder it was found in. */
export interface FoundCheckout extends Checkout {
  inside: NestedIn
  /** The repositories inside it, itself included, which its unsaved-work check covers. */
  repos: string[]
}

/** The agents the nightly clean covers: unarchived, sandboxed or not, unless left out. */
export async function sweptAgents(): Promise<Task[]> {
  const off = await nightlyCleanOff.get()
  return (await tasks.listAll()).filter(
    (task) => task.archived_at === null && !off.tasks.has(task.id) && !off.workspaces.has(task.workspace_id),
  )
}

/**
 * The folders the sweep looks into: each covered agent's own folders, and the orphans in the work
 * root and Seti's worktrees that their own check lets go (not changed within the last hour).
 */
export async function sweepBases(): Promise<SweepBase[]> {
  const worktrees = await taskLocation.worktreeDirsByTask()
  const clones = await clonesByTask()
  const bases: SweepBase[] = []
  for (const task of await sweptAgents()) {
    if ((await midMoveReason(task.id)) !== null) {
      continue
    }
    const known = { worktrees: worktrees.get(task.id) ?? [], clones: clones.get(task.id) ?? [] }
    for (const folder of await agentFolders(task, known)) {
      if (folder.owned !== null && AGENT_KINDS.has(folder.kind)) {
        bases.push({ inside: folder.owned, owner: task })
      }
    }
  }
  const looks = { scanned: await scanRoots(), clones: [...clones.values()].flat() }
  for (const orphan of await findOrphans(async () => Promise.resolve(null), looks)) {
    if (orphan.kind === 'folder' && orphan.root !== null && ORPHAN_ROOTS.has(orphan.root) && orphan.kept === null) {
      bases.push({ inside: { base: orphan.path, root: orphan.root }, owner: null })
    }
  }
  return bases
}

const gitOrNull = async (repo: string, ...args: string[]): Promise<string | null> =>
  agentGitWithin(GIT_TIMEOUT_MS, repo, ...args).then(
    (out) => (out === '' ? null : out),
    () => null,
  )

/** The repository a checkout's origin names: GitHub `owner/repo`, else the URL; null with none. */
async function repositoryOf(repo: string): Promise<string | null> {
  const url = await gitOrNull(repo, 'config', '--get', 'remote.origin.url')
  return url === null ? null : (githubSlug(url)?.toLowerCase() ?? url)
}

/** A base's repositories, the folders it could not search, and those its own search found. */
interface BaseRepos extends ReposFound {
  shallow: ReadonlySet<string>
}

/**
 * The repositories in a base, and the folders it could not search. In an agent's root the search
 * also goes into each entry of `rw/work` and `rw/tmp`, where clones lie a level or two down; a
 * root moved from the older layout keeps its `rw/tmp` out of the sweep through its grace.
 */
async function reposOf(base: SweepBase, at: number): Promise<BaseRepos | null> {
  const found = await reposIn(base.inside.base, sweepJob(`repos ${base.inside.base}`))
  if (found === null) {
    return null
  }
  const shallow = new Set(found)
  if (base.inside.root !== 'agents' || base.owner === null) {
    return { repos: found, unsearched: [], shallow }
  }
  const { tmp } = agentPaths({ id: base.owner.id, root: base.inside.base })
  const graced = (await moveGraceEnds(base.owner.id, at)) !== null
  const dirs = graced ? [rootWorkFolder(base.inside.base)] : [rootWorkFolder(base.inside.base), tmp]
  const job = { kind: 'repos_each', dirs } as const
  const each = await storageWorker.run(sweepJob(`repos in ${base.inside.base}`), job, { timeoutMs: EACH_TIMEOUT_MS })
  const unsearched = graced ? [...each.unsearched, tmp] : each.unsearched
  return { repos: [...new Set([...found, ...each.repos])], unsearched, shallow }
}

/** The repositories in a base, each with its origin's repository and its age. */
export async function checkoutsIn(base: SweepBase, at: number): Promise<FoundCheckout[]> {
  const found = await reposOf(base, at)
  const kept = base.inside.root === 'agents' ? ROOT_KEPT.map((name) => path.join(base.inside.base, name)) : []
  const skipped = [...kept, ...(found?.unsearched ?? [])]
  const repos = (found?.repos ?? []).filter((dir) => !skipped.some((folder) => within(dir, folder)))
  if (found === null || repos.length === 0) {
    return []
  }
  const born = await storageWorker.run(
    sweepJob(`born ${base.inside.base}`),
    { kind: 'born', dirs: repos },
    { timeoutMs: BORN_TIMEOUT_MS },
  )
  const checkouts: FoundCheckout[] = []
  for (const [i, dir] of repos.entries()) {
    checkouts.push({
      dir,
      inside: base.inside,
      owner: base.owner?.id ?? null,
      repository: await repositoryOf(dir),
      born: born[i] ?? null,
      deep: !found.shallow.has(dir),
      repos: repos.filter((repo) => within(repo, dir)),
    })
  }
  return checkouts
}

/** What ties the clone to a PR: its remotes, branch, HEAD and default branches. */
export async function cloneHead(repo: string): Promise<CloneHead> {
  const branch = await gitOrNull(repo, 'symbolic-ref', '-q', '--short', 'HEAD')
  const head = await gitOrNull(repo, 'rev-parse', '--verify', '-q', 'HEAD')
  const originHead = await gitOrNull(repo, 'symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD')
  const defaults = originHead === null ? USUAL_DEFAULTS : [originHead.replace(/^origin\//, '')]
  return { slugs: await remoteSlugs(repo), branch, head, defaults }
}
