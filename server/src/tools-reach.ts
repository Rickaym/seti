import type { SetiInput, Task } from '@seti/shared'
import { claudeRules } from './approval-ceiling.js'
import { audit } from './audit.js'
import { sandboxed } from './aws-access.js'
import { inBackground } from './background.js'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { deliverInputs, wakeTask } from './inputs.js'
import { watchSessionMcp } from './mcp-session-status.js'
import { controlLink } from './node-link.js'
import { appendMessage, closeIdleSession, openWarmSession, sessionState } from './runner.js'
import type { ToolServerState } from './runtimes/adapter.js'
import { watchSessionIdle } from './session-mirror.js'
import { setiPlugins } from './store/plugins.js'
import { toolNotes } from './store/processes.js'
import { inLane } from './task-lane.js'
import { agentSentence, agentText, outcomesOf, userLine, type ChangeOutcome } from './tools-outcome.js'
import {
  addPending,
  holdPending,
  onToolsChanged,
  pendingTools,
  releasePending,
  type PendingTools,
  type ToolChange,
} from './tools-pending.js'
import { registerTurnPreface, type TurnPreface } from './turn-prompt.js'

/** Switches flipped together within this wait reach the agent in one restart. */
const GATHER_MS = 2000
const START_WAIT_MS = 45_000
const POLL_MS = 1000

const reaching = new Set<string>()
const again = new Set<string>()
const timers = new Map<string, NodeJS.Timeout>()

const sleep = async (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Hands the agent's open process its rules now, so a server turned off loses its tools at once. */
async function pushRules(task: Task): Promise<void> {
  if (!sessionState(task.id).open) {
    return
  }
  await controlLink.command('policy.set', { agent: task.id, policy: await claudeRules(task) }).catch((e: unknown) => {
    process.stderr.write(`tools: task ${task.id}: rules not handed over: ${String(e)}\n`)
  })
}

const statusOf = (taskId: string) => async (): Promise<ToolServerState[] | null> => {
  const { servers } = await controlLink.command('mcp.status', { agent: taskId })
  // The node read them from the runtime's own status call.
  return servers as ToolServerState[] | null
}

/** The servers of the agent's process once they settled; null when its runtime does not say. */
async function settledServers(taskId: string, started: boolean): Promise<ToolServerState[] | null> {
  const read = statusOf(taskId)
  const deadline = Date.now() + START_WAIT_MS
  while (started && (await read().catch(() => null)) === null && Date.now() < deadline) {
    await sleep(POLL_MS)
  }
  await watchSessionMcp(taskId, read)
  return read().catch(() => null)
}

/** Tells the user in one chat line and the agent in its waiting answers, else at its next turn. */
async function report(task: Task, entry: PendingTools, how: { restarted: boolean; started: boolean }) {
  const changes = [...entry.changes.values()]
  const outcomes = await outcomesOf(task, changes, await settledServers(task.id, how.started))
  const notes = entry.notes.map((note) => withOutcome(note, outcomes))
  const tools = notes.length === 0 ? { tools: agentText(outcomes, how.restarted) } : {}
  await inLane(task.id, async () =>
    appendMessage(task.id, {
      kind: 'seti',
      payload: { error: userLine(outcomes, how.restarted), setting: 'access', ...tools },
    }),
  )
  await audit.record({
    actor: 'system',
    kind: 'task.tools_reloaded',
    subject_type: 'task',
    subject_id: task.id,
    summary: `${how.restarted ? 'Restarted' : 'Updated'} the session of task "${task.title}" for its MCP servers and plugins`,
    detail: { title: task.title, restarted: how.restarted, ...auditOf(outcomes) },
  })
  releasePending(task.id)
  await pushRules(task)
  if (notes.length > 0) {
    await deliverInputs(task.id, notes)
    await wakeTask(task.id)
  }
}

/** Names by how they reached the process; reasons are the plain words the cards show. */
const auditOf = (outcomes: readonly ChangeOutcome[]) => ({
  turned_on: outcomes.filter((o) => o.change.on).map((o) => o.change.name),
  turned_off: outcomes.filter((o) => !o.change.on).map((o) => o.change.name),
  failed: outcomes.filter((o) => o.ok === false).map((o) => `${o.change.name}: ${o.reason ?? 'no reason given'}`),
})

/** An answer the agent waits on, with what came of its server. */
function withOutcome(note: SetiInput, outcomes: readonly ChangeOutcome[]): SetiInput {
  const own = outcomes.find((o) => note.subject === `the MCP server ${o.change.name}`)
  return own === undefined ? note : { ...note, body: `${agentSentence(own)} Carry on with what needed it.` }
}

/** Loads plugins into an unsandboxed agent's idle process; a sandbox mounts its plugins at start. */
async function addLive(task: Task, entry: PendingTools): Promise<'applied' | 'busy' | 'no'> {
  const changes = [...entry.changes.values()]
  const plugins = new Map((await setiPlugins.list()).map((plugin) => [plugin.id, plugin.path]))
  const paths = changes.flatMap((change) => {
    const path = change.kind === 'plugin' && change.on ? plugins.get(change.id) : undefined
    return path === undefined ? [] : [path]
  })
  if (paths.length !== changes.length || (await sandboxed(task))) {
    return 'no'
  }
  const { outcome } = await controlLink.command('plugins.add', { agent: task.id, paths })
  return outcome === 'unsupported' ? 'no' : outcome
}

/** Opens a process for an agent without one, unless a message opened one meanwhile. */
const openIfClosed = async (taskId: string) =>
  inLane(taskId, async () => {
    if (!sessionState(taskId).open) {
      await openWarmSession(taskId)
    }
  })

/**
 * Carries what waits into the agent's process. Without a process, the next start loads it, and an
 * answer the agent waits on opens one first. A process that has it already only reports. Plugins
 * load live into an unsandboxed process; anything else restarts an idle process, resuming its
 * conversation. A busy agent keeps it waiting until its turn and background work end.
 */
async function reach(taskId: string): Promise<void> {
  const task = await tasks.get(taskId)
  const entry = holdPending(taskId)
  if (task === undefined || entry === undefined || task.archived_at !== null) {
    releasePending(taskId)
    return
  }
  const { stale } = await controlLink.command('session.stale', { agent: taskId })
  if (stale === null && entry.notes.length === 0) {
    releasePending(taskId)
    if (entry.line !== null) {
      await inLane(taskId, async () =>
        appendMessage(taskId, { kind: 'seti', payload: { error: entry.line ?? '', setting: 'access' } }),
      )
    }
    return
  }
  if (stale !== true) {
    await openIfClosed(taskId)
    await report(task, entry, { restarted: false, started: stale === null })
    return
  }
  const live = await addLive(task, entry)
  if (live === 'applied') {
    await report(task, entry, { restarted: false, started: false })
  } else if (live === 'busy' || !(await closeIdleSession(taskId))) {
    releasePending(taskId, true)
  } else {
    await openIfClosed(taskId)
    await report(task, entry, { restarted: true, started: true })
  }
}

async function settle(taskId: string): Promise<void> {
  if (reaching.has(taskId)) {
    again.add(taskId)
    return
  }
  reaching.add(taskId)
  try {
    await reach(taskId)
  } catch (e) {
    releasePending(taskId, true)
    process.stderr.write(`tools: task ${taskId}: ${errorText(e)}\n`)
  } finally {
    reaching.delete(taskId)
    if (again.delete(taskId)) {
      settleSoon(taskId)
    }
  }
}

function settleSoon(taskId: string, ms = GATHER_MS): void {
  clearTimeout(timers.get(taskId))
  const timer = setTimeout(() => {
    timers.delete(taskId)
    inBackground('tools reach', async () => settle(taskId))
  }, ms)
  timer.unref()
  timers.set(taskId, timer)
}

async function changed(task: Task, changes: readonly ToolChange[], line: string): Promise<void> {
  addPending(task.id, changes, line)
  if (changes.some((change) => change.kind === 'mcp' && !change.on)) {
    await pushRules(task)
  }
  settleSoon(task.id)
}

async function noted(taskId: string, input: SetiInput): Promise<boolean> {
  const entry = pendingTools(taskId)
  if (entry !== undefined) {
    entry.notes.push(input)
    if (timers.has(taskId)) {
      settleSoon(taskId, 0)
    }
  }
  return Promise.resolve(entry !== undefined)
}

/** What reached the agent's process since its last turn, which it learns before its next. */
async function toolsPreface(taskId: string): Promise<TurnPreface | null> {
  const notes = await toolNotes.sinceLastTurn(taskId)
  return notes.length === 0 ? null : { text: notes.join('\n'), count: notes.length }
}

/** Carries servers and plugins the user turns on or off into agents' running processes. */
export function startToolsReach(): void {
  onToolsChanged(changed, noted)
  registerTurnPreface(toolsPreface)
  watchSessionIdle((taskId) => {
    if (pendingTools(taskId) !== undefined && !reaching.has(taskId)) {
      settleSoon(taskId)
    }
  })
}
