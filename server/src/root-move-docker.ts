import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { agentPaths, newAgentRoot } from './agent-paths.js'
import { engineDirs, engineTarget, stopEngine } from './containers/engine.js'
import { errorText } from './error-text.js'
import { within, withinFolder } from './path-within.js'
import { engineRecords, type EngineRecord } from './root-move-docker-records.js'

/** One host path a container or volume binds, and what the move does to it. */
interface DockerBind {
  /** The path as the agent's engine sees it, which the record names. */
  source: string
  /** Its place on the host after the move; null when the move leaves it where it is. */
  after: string | null
  /**
   * The nearest path at or above it that existed before the move, as the engine sees it, with
   * its device and inode then; verify asks the agent's sandbox for the same.
   */
  probe: { path: string; id: string } | null
  /** Why a container cannot use it after the move unless it is made again; null when it can. */
  recreate: string | null
}

/** A container or volume of the agent's engine and what the move does to each path it binds. */
export interface DockerItem extends Omit<EngineRecord, 'sources'> {
  binds: DockerBind[]
  /** What its compose project does after the move, when that changes; else null. */
  note: string | null
}

/** What a move does to the agent's own Docker engine, worked out from its records on disk. */
export interface DockerPlan {
  /** The engine's storage, in the agent's home, before and after the move. */
  data: { from: string; to: string }
  items: DockerItem[]
  /** Entries of its records Seti may not read; absent in records of older moves. */
  unreadable?: number
}

/** How the old sandbox showed the agent's folders to its engine, and how the move changes them. */
export interface DockerView {
  /** The user's home path, where the old sandbox showed the agent's home. */
  home: string
  /** The old sandbox folder, which holds the agent's home and /tmp. */
  sandbox: string
  /** Folders the old sandbox bound at their own paths. */
  bound: string[]
  /** Folders the move renames that stay links at their old paths: working folder and workspace. */
  linked: string[]
  /** A host path's place after the move. */
  rewrite: (target: string) => string
}

/** Where a path the engine saw is on the host: in a folder bound at its path, /tmp or the home. */
function hostOf(source: string, view: DockerView): { host: string; base: string } {
  const bound = view.bound.find((dir) => within(source, dir))
  if (bound !== undefined) {
    return { host: source, base: bound }
  }
  if (within(source, '/tmp')) {
    return { host: path.join(view.sandbox, 'tmp', path.relative('/tmp', source)), base: '/tmp' }
  }
  if (within(source, view.home)) {
    return { host: path.join(view.sandbox, 'home', path.relative(view.home, source)), base: view.home }
  }
  return { host: source, base: '/' }
}

/** The nearest path at or above the source that exists, as the engine sees it, with its identity. */
function probeOf(source: string, host: string, base: string): DockerBind['probe'] {
  let seen = source
  let at = host
  while (withinFolder(seen, base)) {
    const stat = fs.statSync(at, { bigint: true, throwIfNoEntry: false })
    if (stat !== undefined) {
      return { path: seen, id: `${String(stat.dev)}:${String(stat.ino)}` }
    }
    if (seen === base || path.dirname(seen) === seen) {
      return null
    }
    seen = path.dirname(seen)
    at = path.dirname(at)
  }
  return null
}

/** Why the source stops working after the move unless its container is made again; null if not. */
function recreateReason(source: string, view: DockerView, probe: DockerBind['probe']): string | null {
  if (!path.isAbsolute(source) || /[\n\0]/.test(source)) {
    return 'it binds a path Seti cannot check'
  }
  if (withinFolder(view.home, source)) {
    return `it binds ${source}, which after the move holds links into the agent's home, not the home`
  }
  const holds = view.linked.find((dir) => dir !== source && withinFolder(dir, source))
  if (holds !== undefined) {
    return `it binds ${source}, which holds ${holds}; after the move that is a link no container follows`
  }
  return probe?.path === view.home
    ? `it binds ${source}, which does not exist; the old home path links only to what exists`
    : null
}

function bindOf(source: string, view: DockerView): DockerBind {
  const { host, base } = hostOf(source, view)
  const after = view.rewrite(host)
  if (after === host) {
    return { source, after: null, probe: null, recreate: recreateReason(source, view, null) }
  }
  const probe = probeOf(source, host, base)
  return { source, after, probe, recreate: recreateReason(source, view, probe) }
}

/** A compose project's name as compose makes it from a folder's name. */
const projectName = (dir: string) =>
  path
    .basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')

/** What changes for the container's compose project when it was named after a folder that moves. */
function composeNote(record: EngineRecord, view: DockerView): string | null {
  const { compose } = record
  if (compose === null) {
    return null
  }
  if (projectName(compose.dir) !== compose.project) {
    return null
  }
  const { host } = hostOf(compose.dir, view)
  const after = view.rewrite(host)
  if (after === host || projectName(after) === compose.project) {
    return null
  }
  return `docker compose in ${after} names its project ${projectName(after)}; pass -p ${compose.project} to keep this one`
}

/**
 * What a move does to the agent's own Docker engine: its storage in the agent's home moves with
 * the home, and each container and bind volume, read from its record on disk, keeps each path
 * it binds through the links the move leaves, or needs making again. Null with Docker off.
 */
export async function dockerPlanOf(task: Task, view: DockerView): Promise<DockerPlan | null> {
  if (!task.docker) {
    return null
  }
  const own = { home: path.join(view.sandbox, 'home'), tmp: path.join(view.sandbox, 'tmp') }
  const from = engineDirs(own).data
  const read = await engineRecords(from, newAgentRoot(task.id))
  const items = read.records.map(({ sources, ...record }) => ({
    ...record,
    binds: sources.map((source) => bindOf(source, view)),
    note: composeNote({ ...record, sources }, view),
  }))
  return { data: { from, to: view.rewrite(from) }, items, unreadable: read.unreadable }
}

/** A name or path from a record as plain printable ASCII, for the operator's terminal. */
export const shown = (value: string) => value.replace(/[^\x20-\x7e]/g, '?').slice(0, 200)

const named = (items: readonly Pick<DockerItem, 'name'>[]) => items.map((item) => shown(item.name)).join(', ')

function lineOf(item: DockerItem): string {
  const id = item.kind === 'container' ? ` (${item.id.slice(0, 12)})` : ''
  const traits = [
    ...(item.running ? ['running'] : []),
    ...(item.restarts === null ? [] : [`starts with its engine (restart ${item.restarts})`]),
  ]
  const reasons = item.binds.flatMap((bind) => (bind.recreate === null ? [] : [bind.recreate]))
  const verdict = reasons.length > 0 ? `needs recreating: ${reasons.map(shown).join('; ')}` : 'keeps working'
  const through = item.binds.flatMap((bind) =>
    bind.after === null || bind.recreate !== null ? [] : [`${shown(bind.source)} resolves to ${bind.after}`],
  )
  const listed = traits.length > 0 ? `, ${traits.join(', ')}` : ''
  const head = `${item.kind} ${shown(item.name)}${id}${listed}`
  return [`${head}: ${verdict}`, ...through, ...(item.note === null ? [] : [shown(item.note)])].join('; ')
}

/** Why Seti cannot vouch for the engine's containers: records it may not read; null when none. */
function unreadNote(plan: Pick<DockerPlan, 'unreadable'> | null | undefined): string | null {
  const count = plan?.unreadable ?? 0
  return count === 0 ? null : `its engine's records cannot be read by Seti: ${String(count)} entries unreadable`
}

/** One line per container and volume for the dry run, after one for records Seti cannot read. */
export const dockerLines = (plan: DockerPlan | null): string[] => {
  const unread = unreadNote(plan)
  return [...(unread === null ? [] : [unread]), ...(plan?.items ?? []).map(lineOf)]
}

/** The containers and volumes a path of which stops working after the move. */
export const toRecreate = (plan: DockerPlan | null | undefined): DockerItem[] =>
  (plan?.items ?? []).filter((item) => item.binds.some((bind) => bind.recreate !== null))

/** The containers that start when their engine starts, which verify therefore does not start. */
const startingWithEngine = (plan: DockerPlan | null | undefined): DockerItem[] =>
  (plan?.items ?? []).filter((item) => item.restarts !== null)

/**
 * Why the move waits for the operator's word: containers that need making again after it, or
 * records Seti cannot read, which only `seti roots move <id> --recreate-containers` accepts;
 * nothing is ever removed.
 */
export function recreateRefusal(taskId: string, plan: DockerPlan | null, accepted: boolean): string | null {
  const items = toRecreate(plan)
  const unread = unreadNote(plan)
  if ((items.length === 0 && unread === null) || accepted) {
    return null
  }
  const why = [
    ...(unread === null ? [] : [unread]),
    ...(items.length === 0 ? [] : [`containers need recreating after the move: ${named(items)}`]),
  ]
  return `${why.join('; ')}; run seti roots move ${taskId} --recreate-containers to move it anyway`
}

/** Why `move-all` leaves the agent to a move by hand whatever its kind; null when it does not. */
export function heldReason(plan: DockerPlan | null): string | null {
  const unread = unreadNote(plan)
  if (unread !== null) {
    return `${unread}; move it by hand`
  }
  const recreate = toRecreate(plan)
  if (recreate.length > 0) {
    return `containers need recreating after the move (${named(recreate)}); move it by hand`
  }
  const starting = startingWithEngine(plan)
  return starting.length === 0
    ? null
    : `containers start with its engine (${named(starting)}), so verify cannot start it; move and check it by hand`
}

/** The agent's engine storage where it is now: in its root once moved, else its old sandbox home. */
export const engineDataOf = (task: Pick<Task, 'id' | 'root'>) => engineDirs(agentPaths(task)).data

/** Why the agent's running engine holds a move or an undo: containers that run; null when none do. */
export async function engineWait(task: Pick<Task, 'id' | 'root'>): Promise<string | null> {
  if (engineTarget(task.id) === null) {
    return null
  }
  try {
    const read = await engineRecords(engineDataOf(task), newAgentRoot(task.id))
    const running = read.records.filter((record) => record.running)
    if (running.length > 0) {
      return `its containers run: ${named(running)}; stop them first`
    }
    return read.unreadable === 0
      ? null
      : `its engine runs and Seti cannot read ${String(read.unreadable)} entries of its records; stop it first`
  } catch (e) {
    return `its engine runs and its records cannot be read: ${errorText(e)}`
  }
}

/**
 * Stops the agent's engine before a move or an undo when none of its containers runs, keeping its
 * storage; its next sandbox starts it again. Resolves to why it must wait, or null.
 */
export async function settleEngine(task: Pick<Task, 'id' | 'root'>): Promise<string | null> {
  const wait = await engineWait(task)
  if (wait === null && engineTarget(task.id) !== null) {
    await stopEngine(task.id)
  }
  return wait
}
