import type { Task } from '@seti/shared'
import { z } from 'zod'
import { tasks } from '../db.js'
import { OUTSIDE_REACH } from '../ea-guard.js'
import { HttpError } from '../http.js'
import { delegates } from '../store/delegates.js'
import { ensureMember } from '../team.js'
import { setiToolNamed as named } from './catalog.js'
import { AWAIT_TOOL, peerTarget } from './peers.js'
import { pickOne } from './refs.js'
import type { SetiTool } from './tool.js'

/** Reads that at Seti control Self take the caller or a worker it started, by this argument. */
export const ON_SELF_OR_WORKER: Readonly<Record<string, string>> = {
  get_task: 'task',
  list_subtasks: 'task',
  get_subtask: 'task',
  find_in_transcript: 'task',
  read_transcript: 'task',
}

/** Tools that at Seti control Self act only on a worker the caller started, by this argument. */
export const ON_OWN_WORKER: Readonly<Record<string, string>> = {
  stop_task: 'task',
  hand_over_updates: 'task',
  restart_agent_session: 'task',
  archive_agent: 'task',
}

const without = (value: object, key: string) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key))

const argsOf = (args: unknown): Record<string, unknown> =>
  typeof args === 'object' && args !== null ? { ...(args as Record<string, unknown>) } : {}

/** The read with its agent argument optional: left out, Seti fills in the caller. */
function onSelfOrWorker(entry: SetiTool, key: string): SetiTool {
  const given = entry.input[key]
  return {
    ...entry,
    description: `${entry.description} At Seti control Self: you, or a worker you started; left out, you.`,
    input: given === undefined ? entry.input : { ...entry.input, [key]: z.optional(given) },
    call: async (args, ctx) => {
      const sent = argsOf(args)
      return entry.call({ ...sent, [key]: sent[key] ?? ctx.caller.id }, ctx)
    },
  }
}

function onOwnWorker(entry: SetiTool): SetiTool {
  return { ...entry, description: `${entry.description} At Seti control Self: only a worker you started.` }
}

/** start_task without a workspace: a worker joins its lead's, where the user sees both. */
function startInOwnWorkspace(entry: SetiTool): SetiTool {
  return {
    ...entry,
    description:
      `${entry.description} At Seti control Self it joins your workspace, and you manage only the ` +
      'workers you start: wait for, read, stop, restart and archive them.',
    input: without(entry.input, 'workspace'),
    call: async (args, ctx) => entry.call(without(argsOf(args), 'workspace'), ctx),
  }
}

const idOf = (row: unknown): string =>
  typeof row === 'object' && row !== null && 'id' in row && typeof row.id === 'string' ? row.id : ''

/** list_tasks holding only the caller and the workers it started. */
function listOwnWorkers(entry: SetiTool): SetiTool {
  return {
    ...entry,
    description: 'List you and the workers you started, with their status, repos and linked PRs.',
    call: async (args, ctx) => {
      const rows: unknown = await entry.call(args, ctx)
      const mine = new Set((await workersOf(ctx.caller.id)).map((task) => task.id).concat(ctx.caller.id))
      return Array.isArray(rows) ? rows.filter((row: unknown) => mine.has(idOf(row))) : rows
    },
  }
}

/** The tools Self gives an agent no agent started: starting workers and acting on its own. */
export const WORKER_TOOLS: readonly SetiTool[] = [
  startInOwnWorkspace(named('start_task')),
  listOwnWorkers(named('list_tasks')),
  ...Object.keys(ON_OWN_WORKER).map((name) => onOwnWorker(named(name))),
]

/** The reads that at Self name the caller or a worker, which replace their caller-only forms. */
export const WORKER_READS: readonly SetiTool[] = Object.entries(ON_SELF_OR_WORKER).map(([name, key]) =>
  onSelfOrWorker(named(name), key),
)

/** Whether the agent leads workers at Self: one another agent started never does. */
const leadsAtSelf = (task: Pick<Task, 'seti_control' | 'delegated_by'>): boolean =>
  task.seti_control === 'self' && task.delegated_by === null

/** How an agent leads workers: it starts them, keeps reaching those it started, or neither. */
export type Leading = 'starts' | 'keeps' | 'none'

/**
 * An agent no agent started, at Self or Full, starts workers while its Workers switch is on; off,
 * it keeps reaching the workers it started while any of them is unarchived.
 */
export async function leadingOf(
  task: Pick<Task, 'id' | 'seti_control' | 'delegated_by' | 'workers'>,
): Promise<Leading> {
  if (task.seti_control === 'off' || task.delegated_by !== null) {
    return 'none'
  }
  if (task.workers) {
    return 'starts'
  }
  return (await delegates.live(task.id)) > 0 ? 'keeps' : 'none'
}

/** Every agent the caller started, archived or not; a worker's workers are not its own. */
async function workersOf(callerId: string): Promise<Task[]> {
  return (await tasks.listAll()).filter((task) => task.delegated_by === callerId)
}

/** The seti tool a lead and its workers message each other with, below Seti control Full. */
export const MESSAGE_TOOL = 'post_team_chat'

const OUTSIDE_MESSAGES =
  'You can message only the workers you started and the agent that started you; the user can give you Full'

/**
 * The agent a lead or a worker may message below Seti control Full: an unarchived worker it
 * started, or the agent that started it, by id, title or @handle. Any other is refused.
 */
export async function messageTarget(caller: Task, ref: unknown): Promise<Task> {
  const allowed = (await tasks.listAll()).filter(
    (task) => task.archived_at === null && (task.delegated_by === caller.id || task.id === caller.delegated_by),
  )
  const wanted = typeof ref === 'string' ? ref.trim().replace(/^@/, '') : ''
  for (const task of allowed) {
    if ((await ensureMember(task)).handle === wanted) {
      return task
    }
  }
  try {
    return pickOne(allowed, wanted, 'agent', (task) => [task.id, task.title])
  } catch {
    throw new HttpError(403, OUTSIDE_MESSAGES)
  }
}

const targetKey = (tool: string): string | undefined => ON_SELF_OR_WORKER[tool] ?? ON_OWN_WORKER[tool]

/**
 * The workers a call at Seti control Self may act on besides the caller: the one its agent
 * argument names when the caller started it, and below Full the agent a message goes to or the
 * group chat member an await names. A reference to any other agent is refused here, before the
 * tool runs, without saying which agents exist; every other call reaches none.
 */
export async function workerReach(caller: Task, tool: string, args: unknown): Promise<string[]> {
  if (tool === MESSAGE_TOOL && caller.seti_control !== 'full') {
    return [(await messageTarget(caller, argsOf(args).to)).id]
  }
  if (tool === AWAIT_TOOL && caller.seti_control !== 'full') {
    return [(await peerTarget(caller, argsOf(args).task)).id]
  }
  const key = targetKey(tool)
  const ref = key === undefined ? undefined : argsOf(args)[key]
  if (!leadsAtSelf(caller) || typeof ref !== 'string' || ref === caller.id) {
    return []
  }
  const candidates = [caller, ...(await workersOf(caller.id))]
  try {
    const target = pickOne(candidates, ref, 'agent', (task) => [task.id, task.title])
    return target.id === caller.id ? [] : [target.id]
  } catch {
    throw new HttpError(403, OUTSIDE_REACH)
  }
}
