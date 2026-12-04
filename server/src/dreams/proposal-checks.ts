import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { rebuildableKind } from '../folder-scans.js'
import { folderUnsavedWork } from '../git-state.js'
import { agentGitWithin } from '../git.js'
import { scratchDirOf, usedDirs, within } from '../owned-dirs.js'
import { SETI_FILES, workspaceDir } from '../workspace/dir.js'
import { look, type Unused, type UnusedRoot } from './idle.js'

/** `trash_item_max`: the largest thing one clean-up may move into the trash. */
const TRASH_ITEM_MAX = 5 * 1024 ** 3
const GIT_MS = 15_000
/** Workspace entries Seti writes or holds for the user, which no clean-up may touch. */
const SETI_HELD: ReadonlySet<string> = new Set([...SETI_FILES, 'uploads', 'inbox', 'secrets', 'dreams'])

type Agent = Pick<Task, 'id' | 'cwd' | 'dirs' | 'repos'>

/** What a clean-up moves into the trash, once every check passed. */
export interface Checked {
  path: string
  bytes: number
}

const gitIn = async (dir: string, ...args: string[]) => agentGitWithin(GIT_MS, dir, ...args)
const gitOrNull = async (dir: string, ...args: string[]) => gitIn(dir, ...args).catch(() => null)

/** The folders Seti made for the agent that a dream's tidy may work in: its scratch and workspace. */
export function tidyRoots(agent: Agent): UnusedRoot[] {
  const scratch = scratchDirOf(agent)
  return [
    ...(scratch === null ? [] : [{ dir: scratch, keep: new Set<string>() }]),
    { dir: workspaceDir(agent.id), keep: SETI_HELD },
  ]
}

/** Why a path is not a plain, real path inside a folder Seti made for the agent; null when it is. */
function placeRefusal(target: string, agent: Agent, others: readonly Agent[]): string | null {
  if (!path.isAbsolute(target) || path.normalize(target) !== target || target.endsWith(path.sep)) {
    return `${target} is not a plain absolute path`
  }
  const real = fs.existsSync(target) ? fs.realpathSync(target) : null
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
async function gitRefusal(target: string): Promise<string | null> {
  const dir = fs.statSync(target).isDirectory() ? target : path.dirname(target)
  const top = await gitOrNull(dir, 'rev-parse', '--show-toplevel')
  if (top === null || top === target) {
    return top === target ? `${target} is a whole checkout` : folderUnsavedWork(target)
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
function changedRefusal(target: string, listed: Unused | undefined): string | null {
  if (listed === undefined) {
    return `${target} is not on Seti's list of long-unused files`
  }
  const now = look(target)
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
  const refusal = placeRefusal(target, agent, others) ?? changedRefusal(target, listed.get(target))
  if (refusal !== null) {
    return refusal
  }
  const git = await gitRefusal(target)
  if (git !== null) {
    return git
  }
  const { bytes } = look(target)
  return bytes > TRASH_ITEM_MAX ? `${target} is over 5 GB, too large for the trash` : { path: target, bytes }
}
