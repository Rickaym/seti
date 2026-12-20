import { classifyFailure, type Task } from '@seti/shared'
import { contextBudget } from './context-plan.js'
import { knownServers, serverProblems, taskMcpServers } from './mcp-selection.js'
import { sessionMcp } from './mcp-session-status.js'
import { agentCapabilities } from './runtimes/capabilities.js'
import { isRunning, sessionState } from './session-mirror.js'
import { taskInputs } from './store/inputs.js'
import { pendingTools } from './tools-pending.js'

const MAX_ITEMS = 30

/** Prefer the session report and identify any fallback to a cached probe. */
async function toolHealth(task: Task) {
  const pending = pendingTools(task.id)
  const problems = serverProblems(task.runtime)
  const known = new Map(knownServers().map((server) => [server.name, server]))
  const servers = (await taskMcpServers(task.id, false)).filter((server) => server.enabled)
  const report = await sessionMcp(task.id)
  const observed = new Map(report?.servers.map((server) => [server.name, server.status]))
  const issues = servers.flatMap(({ name }) => {
    const snapshot = known.get(name)
    const reason = problems(name)
    if (reason !== null) {
      return [{ name, reason }]
    }
    const status = observed.get(name)
    if (status !== undefined) {
      return status === 'connected'
        ? []
        : [{ name, reason: `Last session: ${status}. Check the server and its sign-in.` }]
    }
    if (report !== null && sessionState(task.id).open) {
      return [{ name, reason: 'Enabled but absent from the last session report. Check pending tool changes.' }]
    }
    if (snapshot === undefined) {
      return [{ name, reason: 'No cached probe. Check the MCP server in Settings.' }]
    }
    if (snapshot.status !== 'connected') {
      return [{ name, reason: `Last probe: ${snapshot.status}. Check the server and its sign-in.` }]
    }
    return []
  })
  const waiting = Array.from(pending?.changes.values() ?? [], ({ name, kind, on }) => ({ name, kind, on }))
  return {
    enabled_mcp: servers.length,
    session_report_at: report?.at ?? null,
    issue_count: issues.length,
    issues: issues.slice(0, MAX_ITEMS),
    pending_count: waiting.length,
    pending: waiting.slice(0, MAX_ITEMS),
  }
}

/** Only estimates from the next launch plan, never the text of the instructions or messages. */
async function contextHealth(task: Task) {
  const { parts, window, note } = await contextBudget(task)
  return {
    declared_window: window,
    estimated_start_tokens: parts.reduce((sum, part) => sum + part.tokens, 0),
    largest: parts.slice(0, 4),
    note,
  }
}

/** Self inspection must work even when a provider, its credentials or a tool is unavailable. */
export async function agentDiagnostics(task: Task) {
  const [tools, context, waiting] = await Promise.all([
    toolHealth(task).catch(() => null),
    contextHealth(task).catch(() => null),
    taskInputs.pending(task.id, MAX_ITEMS + 1),
  ])
  const { open, background } = sessionState(task.id)
  const failure =
    task.last_error === null
      ? null
      : classifyFailure(task.last_error, { runtime: task.runtime, sandboxed: task.sandbox })
  return {
    task_id: task.id,
    runtime: task.runtime,
    capabilities: agentCapabilities(task.runtime),
    session: { open, running: isRunning(task.id), background, status: task.status },
    waiting_updates: Math.min(waiting.length, MAX_ITEMS),
    more_waiting: waiting.length > MAX_ITEMS,
    last_failure: failure?.kind ?? null,
    tools,
    context,
    next_steps: [
      ...(tools === null ? ['Tool configuration could not be read. Retry agent_access.'] : []),
      ...(context === null ? ['The context estimate is unavailable. Check the selected model and endpoint.'] : []),
      ...(tools !== null && tools.pending_count > 0
        ? ['Tool changes are pending. Let active work finish before checking again.']
        : []),
      ...(failure?.kind === 'auth' ? ['Check the login or API connection assigned to the agent credential.'] : []),
      ...(failure?.kind === 'context'
        ? ['Use the largest context sections to choose what to trim or retrieve on demand.']
        : []),
    ],
  }
}
