import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { extraDirs, type Task } from '@seti/shared'
import { ownInRoot } from './agent-root.js'
import { refuseArchived } from './archive-guard.js'
import { audit } from './audit.js'
import { AGENTS_ROOT, CLAUDE_HOME, SCRATCH_ROOT, SETI_HOME, WORKTREE_ROOT } from './config.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { within } from './path-within.js'
import { mountProblem, type MountRules } from './sandbox-mount-rules.js'
import { sandboxHiddenPaths } from './sandbox.js'
import { sandboxContext } from './session-options.js'
import { sandboxPolicy } from './store/sandbox.js'
import { taskLocation } from './store/task-location.js'

const WHAT = "change an agent's folders"

function expandHome(raw: string): string {
  if (raw === '~') {
    return os.homedir()
  }
  return raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw
}

const hiddenSegment = (dir: string) =>
  !within(dir, WORKTREE_ROOT) && dir.split(path.sep).some((part) => part.startsWith('.'))

/** What decides whether a folder can open in the agent's sandbox. */
export async function mountRulesFor(task: Task): Promise<MountRules> {
  const ctx = sandboxContext()
  return {
    home: ctx.home,
    setiHome: SETI_HOME,
    worktreeRoot: WORKTREE_ROOT,
    claudeHome: CLAUDE_HOME,
    hidden: sandboxHiddenPaths(await sandboxPolicy.get(), ctx),
    agents: { root: AGENTS_ROOT, own: ownInRoot(task) },
  }
}

/** The real directory a path the user typed names; refused where no sandbox may mount it. */
async function checkFolder(task: Task, raw: string): Promise<string> {
  const expanded = expandHome(raw.trim())
  if (!path.isAbsolute(expanded)) {
    throw new HttpError(400, 'Give an absolute path, or one under ~/')
  }
  const given = path.resolve(expanded)
  if (fs.statSync(given, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new HttpError(400, `${given} is not an existing folder`)
  }
  const dir = fs.realpathSync(given)
  if (hiddenSegment(dir)) {
    throw new HttpError(400, `${dir} is a hidden folder or inside one`)
  }
  const problem = mountProblem(dir, await mountRulesFor(task))
  if (problem !== null) {
    throw new HttpError(400, problem)
  }
  if (within(SCRATCH_ROOT, dir)) {
    throw new HttpError(400, `${dir} holds every agent's own folder`)
  }
  return dir
}

/** The folder of the agent's that already holds `dir`, read only ones included. */
function holderOf(task: Task, dir: string): string | undefined {
  return [task.cwd, ...extraDirs(task), ...task.read_dirs].find((root) => within(dir, root))
}

/**
 * Gives an agent another folder from its next session on: mounted read only unless the user
 * turned that off, and offered to Claude Code as an additional directory, whose skills it loads.
 */
export async function addTaskFolder(task: Task, input: { path: string; read_only: boolean }): Promise<string> {
  refuseDelegates(WHAT)
  refuseArchived(task)
  const dir = await checkFolder(task, input.path)
  const holder = holderOf(task, dir)
  if (holder !== undefined) {
    throw new HttpError(409, holder === dir ? `${dir} is already one of its folders` : `${holder} already holds ${dir}`)
  }
  await taskLocation.addDir(task.id, dir, input.read_only)
  await audit.record({
    actor: 'user',
    kind: 'task.dir_added',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Gave task "${task.title}" ${dir}${input.read_only ? ' to read' : ' to edit'}`,
    detail: { title: task.title, dir, read_only: input.read_only },
  })
  return dir
}

/** Takes a folder the user gave off an agent from its next session on; nothing on disk changes. */
export async function removeTaskFolder(task: Task, raw: string): Promise<void> {
  refuseDelegates(WHAT)
  refuseArchived(task)
  const dir = path.resolve(expandHome(raw.trim()))
  if (dir === task.cwd) {
    throw new HttpError(409, `${dir} is the working folder, which stays`)
  }
  const readOnly = task.read_dirs.includes(dir)
  if (!readOnly && !task.dirs.includes(dir)) {
    throw new HttpError(404, `${dir} is not one of its folders`)
  }
  await taskLocation.removeDir(task.id, dir)
  await audit.record({
    actor: 'user',
    kind: 'task.dir_removed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Took ${dir} off task "${task.title}"`,
    detail: { title: task.title, dir, read_only: readOnly },
  })
}
