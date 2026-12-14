import type { RestartSessionRequest, StoredRuntime, Task } from '@seti/shared'
import { auditTask } from './audit.js'
import { moveRuntime, refuseMove, type Move, type Moved } from './crew/continue-on.js'
import { tasks } from './db.js'
import { refuseOnSelf } from './ea-guard.js'
import { HttpError } from './http.js'
import {
  appendMessage,
  endSession,
  isRunning,
  openWarmSession,
  sessionState,
  stopTurn,
  type TurnPreface,
} from './runner.js'
import { pickedRuntime } from './runtime-offers.js'
import { sessionRestarts } from './store/processes.js'
import { taskSessions } from './store/task-sessions.js'
import { inLane } from './task-lane.js'

const NOTE = 'Session restarted; the conversation continues'

const ENDED =
  'The conversation continues, but background shells, processes and subagents ' +
  'you started before the restart have ended; start again any you still need.'

const PREFACE: Record<StoredRuntime, string> = {
  claude: `The user restarted your Claude Code session from Seti, so your tools, MCP servers and plugins were loaded again. ${ENDED}`,
  codex: `The user restarted your Codex session from Seti, so your tools and Seti's tools were loaded again. ${ENDED}`,
  gemini: `The user restarted your Gemini CLI session from Seti, so Seti's tools were loaded again. ${ENDED}`,
}

/** The latest restart since the agent last read a message, so it knows what ended with it. */
export async function restartPreface(taskId: string): Promise<TurnPreface | null> {
  if (!(await sessionRestarts.sinceLastTurn(taskId))) {
    return null
  }
  return { text: PREFACE[(await tasks.get(taskId))?.runtime ?? 'claude'], count: 1 }
}

/** A move to another runtime, another model on the agent's own runtime, or null for neither. */
type Change = { kind: 'move'; to: Move } | { kind: 'model'; model: string | null } | null

function changeOf(task: Task, input: RestartSessionRequest): Change {
  if (input.runtime === undefined) {
    return null
  }
  const model = input.model ?? null
  return input.runtime === task.runtime
    ? { kind: 'model', model }
    : { kind: 'move', to: { runtime: input.runtime, model } }
}

/** Refuses the model the agent already runs on and one its runtime does not offer. */
async function refuseModel(task: Task, model: string | null): Promise<void> {
  if (model === task.requested_model) {
    throw new HttpError(409, `${task.title} already runs on ${model ?? 'its default model'}.`)
  }
  await pickedRuntime({ runtime: task.runtime, model: model ?? undefined })
}

async function refuseChange(task: Task, change: Change): Promise<void> {
  if (change?.kind === 'move') {
    await refuseMove(task, change.to)
  } else if (change?.kind === 'model') {
    await refuseModel(task, change.model)
  }
}

/** The audit detail of a move or a model change, or nothing for a plain restart. */
function changeDetail(task: Task, change: Change, moved: Moved | null) {
  if (change?.kind === 'model') {
    return { model: change.model, model_was: task.requested_model }
  }
  if (change === null || moved === null) {
    return {}
  }
  return {
    from: moved.from,
    to: change.to.runtime,
    model: change.to.model,
    resumed: moved.resumed,
    bypass_ended: moved.bypassEnded,
    held_to_ceiling: moved.heldToCeiling,
  }
}

const SELF_VERBS = { move: 'move to another runtime', model: 'change the model of' } as const

/** What a restart with these fields does to the task, as a refusal on itself names it. */
export const restartVerb = (task: Task, runtime: StoredRuntime | undefined): string => {
  const change = changeOf(task, { interrupt: false, runtime })
  return change === null ? 'restart' : SELF_VERBS[change.kind]
}

const restartNote = (change: Change): string =>
  change?.kind === 'model'
    ? `Session restarted on ${change.model ?? 'the default model'}; the conversation continues`
    : NOTE

/** Plain restarts in progress, by task id, so a duplicate joins the one already running. */
const restarting = new Map<string, Promise<void>>()

/**
 * Ends the task's runtime process with everything running in it, and opens a new one at once
 * that resumes the conversation; with `runtime`, on that runtime instead (Continue on), or with
 * the agent's own runtime, on the model named there. A running turn is refused unless
 * `interrupt`, which stops it first. A plain restart asked for while one is in progress returns
 * that one's result instead of restarting again.
 */
export async function restartSession(task: Task, input: RestartSessionRequest): Promise<void> {
  const change = changeOf(task, input)
  refuseOnSelf(task.id, restartVerb(task, input.runtime))
  if (change !== null) {
    return restartOnce(task, input, change)
  }
  const current = restarting.get(task.id)
  if (current !== undefined) {
    return current
  }
  const started = restartOnce(task, input, null).finally(() => {
    restarting.delete(task.id)
  })
  restarting.set(task.id, started)
  return started
}

async function restartOnce(task: Task, input: RestartSessionRequest, change: Change): Promise<void> {
  await refuseChange(task, change)
  const interrupted = isRunning(task.id)
  if (interrupted && !input.interrupt) {
    throw new HttpError(409, 'The agent is working. Stop its turn and restart, or wait until it finishes.')
  }
  if (interrupted) {
    await stopTurn(task.id)
  }
  await endSession(task.id)
  const moved = await inLane(task.id, async () => {
    const done = change?.kind === 'move' ? await moveRuntime(task, change.to) : null
    if (change?.kind === 'model') {
      await taskSessions.switchModel(task.id, change.model)
    }
    if (done === null) {
      await appendMessage(task.id, { kind: 'seti', payload: { error: restartNote(change), session: 'restarted' } })
    }
    if (!sessionState(task.id).open) {
      await openWarmSession(task.id)
    }
    return done
  })
  const kind = change?.kind === 'move' ? 'task.runtime_changed' : 'task.session_restarted'
  await auditTask(kind, task, { interrupted, ...changeDetail(task, change, moved) })
}
