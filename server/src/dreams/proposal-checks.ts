import fs from 'node:fs/promises'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { agentPaths, workFolderOf } from '../agent-paths.js'
import { rebuildableKind } from '../folder-scans.js'
import { folderUnsavedWork, reposIn } from '../git-state.js'
import { agentGitWithin } from '../git.js'
import type { Look } from '../idle-walk.js'
import { usedDirs } from '../owned-dirs.js'
import { within } from '../path-within.js'
import { SETI_FILES } from '../workspace/dir.js'
import { dreamJob, lookAt, type Unused, type UnusedRoot } from './idle.js'

/** `trash_item_max`: the largest thing one clean-up may move into the trash. */
const TRASH_ITEM_MAX = 5 * 1024 ** 3
const GIT_MS = 15_000
/** Workspace entries Seti writes or holds for the user, which no clean-up may touch. */
const SETI_HELD: ReadonlySet<string> = new Set([...SETI_FILES, 'uploads', 'inbox', 'secrets', 'dreams'])

type Agent = Pick<Task, 'id' | 'cwd' | 'dirs' | 'repos' | 'root'>

/** What a clean-up moves into the trash, once every check passed. */
export interface Checked {
  path: string
  bytes: number
}

const gitIn = async (dir: string, ...args: string[]) => agentGitWithin(GIT_MS, dir, ...args)
const gitOrNull = async (dir: string, ...args: string[]) => gitIn(dir, ...args).catch(() => null)

/** The folders Seti made for the agent that a dream's tidy may work in: its scratch and workspace. */
export function tidyRoots(agent: Agent): UnusedRoot[] {
  const scratch = workFolderOf(agent)
  return [
    ...(scratch === null ? [] : [{ dir: scratch, keep: new Set<string>() }]),
    { dir: agentPaths(agent).files, keep: SETI_HELD },
  ]
}

/** Why a path is not a plain, real path inside a folder Seti made for the agent; null when it is. */
async function placeRefusal(target: string, agent: Agent, others: readonly Agent[]): Promise<string | null> {
  if (!path.isAbsolute(target) || path.normalize(target) !== target || target.endsWith(path.sep)) {
    return `${target} is not a plain absolute path`
  }
  const real = await fs.realpath(target).catch(() => null)
  if (real === null) {
    return `${target} does not exist`
  }
  if (real !== target) {
    return `${target} goes through a symlink`
  }
  const root = tidyRoots(agent).find((r) => within(target, r.dir))
  if (root === undefined || target === root.dir) {
    return `${target} is not inside a folder Seti made for the agent`
  }
  if (root.keep.has(path.relative(root.dir, target).split(path.sep)[0] ?? '')) {
    return `${target} is Seti's, not the agent's`
  }
  if (usedDirs(agent).some((dir) => within(dir, target))) {
    return `the agent works in ${target}`
  }
  const other = others.find((o) => o.id !== agent.id && usedDirs(o).some((d) => within(d, target) || within(target, d)))
  return other === undefined ? null : `another agent (${other.id}) uses ${target}`
}

/** Why trashing a path would lose work git knows of; null for plain or rebuildable files. */
async function gitRefusal(target: string, agent: Agent): Promise<string | null> {
  const dir = (await fs.stat(target)).isDirectory() ? target : path.dirname(target)
  const top = await gitOrNull(dir, 'rev-parse', '--show-toplevel')
  if (top === target) {
    return `${target} is a whole checkout`
  }
  if (top === null) {
    return folderUnsavedWork(target, undefined, await reposIn(target, dreamJob(agent.id, `repos ${target}`)))
  }
  if ((await gitIn(top, 'ls-files', '--', target)) !== '') {
    return `${target} holds files git tracks`
  }
  const status = await gitIn(top, 'status', '--porcelain', '--ignored', '--untracked-files=all', '--', target)
  if (status.split('\n').some((line) => line.startsWith('??'))) {
    return `${target} holds untracked files git does not ignore`
  }
  return rebuildableKind(target) === null ? `${target} is ignored by git but is not rebuildable output` : null
}

/** Why a listed path no longer counts as unused: anything in it changed since Seti listed it. */
function changedRefusal(target: string, listed: Unused, now: Look): string | null {
  if (now.capped) {
    return `${target} holds too much to tell that nothing in it changed`
  }
  return now.changed > listed.changed ? `${target} changed since Seti listed it` : null
}

/**
 * Checks what a dream proposed for the trash: it is on the list Seti made before the dream,
 * nothing in it changed since, it lies in a folder Seti made for the agent that no agent works
 * in, and moving it loses nothing git would keep. Answers what to move, or why not.
 */
export async function checkProposal(
  target: string,
  agent: Agent,
  others: readonly Agent[],
  listed: ReadonlyMap<string, Unused>,
): Promise<Checked | string> {
  const place = await placeRefusal(target, agent, others)
  if (place !== null) {
    return place
  }
  const known = listed.get(target)
  if (known === undefined) {
    return `${target} is not on Seti's list of long-unused files`
  }
  const now = await lookAt(target, dreamJob(agent.id, `look ${target}`))
  const refusal = changedRefusal(target, known, now) ?? (await gitRefusal(target, agent))
  if (refusal !== null) {
    return refusal
  }
  return now.bytes > TRASH_ITEM_MAX
    ? `${target} is over 5 GB, too large for the trash`
    : { path: target, bytes: now.bytes }
}
