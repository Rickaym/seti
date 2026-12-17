import type { Task } from '@seti/shared'
import { taskMcpSession } from './mcp-access.js'
import { mcpToolPrefix, probedTools } from './mcp-off-context.js'
import { knownServerHost } from './mcp-server-host.js'
import type { ToolServerState } from './runtimes/adapter.js'
import type { ToolChange } from './tools-pending.js'
import { withServerHost } from './url-host.js'

/** How one change reached the agent's process: in place, failed with a reason, or unknown. */
export interface ChangeOutcome {
  change: ToolChange
  /** True once the process has it, false when a server did not connect, null when it cannot tell. */
  ok: boolean | null
  reason: string | null
  tools: string[]
}

const NAMED_TOOLS = 5

/** A server or plugin as the user knows it: a plugin's server by its plugin's name. */
const labelOf = (change: ToolChange) =>
  change.kind === 'plugin' ? change.name : (/^plugin:([^:]+):/.exec(change.name)?.[1] ?? change.name)

const named = (tools: readonly string[]) => {
  if (tools.length === 0) {
    return ''
  }
  const more = tools.length > NAMED_TOOLS ? ` and ${String(tools.length - NAMED_TOOLS)} more` : ''
  return ` (${tools.slice(0, NAMED_TOOLS).join(', ')}${more})`
}

/** Why a server the agent should have is not connected, in the words its card shows. */
async function failure(task: Task, server: ToolServerState | undefined): Promise<string> {
  const name = server?.name ?? ''
  const session = name === '' ? null : await taskMcpSession(task, name)
  const reason =
    session?.reason ?? (server?.error === undefined ? null : withServerHost(server.error, name, knownServerHost(name)))
  if (reason !== null) {
    return reason
  }
  return server === undefined ? 'the session did not load it' : `it is ${server.status}`
}

async function serverOutcome(task: Task, change: ToolChange, servers: readonly ToolServerState[] | null) {
  const server = servers?.find((each) => each.name === change.name)
  if (servers === null) {
    return { change, ok: null, reason: null, tools: [] }
  }
  if (!change.on) {
    return { change, ok: server === undefined || server.status === 'disabled', reason: null, tools: [] }
  }
  if (server?.status === 'connected') {
    return { change, ok: true, reason: null, tools: server.tools ?? probedTools(change.name) }
  }
  const missing = server ?? { name: change.name, status: 'missing', transport: null }
  return { change, ok: false, reason: await failure(task, missing), tools: [] }
}

/** How each change stands in the process the agent has now, from its servers' status. */
export async function outcomesOf(
  task: Task,
  changes: readonly ToolChange[],
  servers: readonly ToolServerState[] | null,
): Promise<ChangeOutcome[]> {
  const outcomes: ChangeOutcome[] = []
  for (const change of changes) {
    if (change.kind === 'mcp') {
      outcomes.push(await serverOutcome(task, change, servers))
    } else {
      const own = (servers ?? []).filter((s) => s.name.startsWith(`plugin:${change.name}:`)).map((s) => s.name)
      outcomes.push({ change, ok: servers === null ? null : true, reason: null, tools: own })
    }
  }
  return outcomes
}

/** What the agent learns of one change, in one sentence. */
export function agentSentence({ change, ok, reason, tools }: ChangeOutcome): string {
  if (change.kind === 'plugin') {
    const servers = tools.length === 0 ? '' : `, with its MCP servers ${tools.join(', ')}`
    return change.on ? `The plugin ${change.name} is loaded${servers}.` : `The plugin ${change.name} is unloaded.`
  }
  if (!change.on) {
    return `The MCP server ${change.name} is off; its tools are gone.`
  }
  if (ok === false) {
    return (
      `The MCP server ${change.name} did not connect: ${reason ?? 'no reason given'}. The user sees this ` +
      'on your access and on the server; do not look for another way in.'
    )
  }
  return `The MCP server ${change.name} is on: its tools start with ${mcpToolPrefix(change.name)}${named(tools)}.`
}

/** What the agent learns of everything that reached it, after how it reached it. */
export function agentText(outcomes: readonly ChangeOutcome[], restarted: boolean): string {
  const how = restarted ? 'Seti restarted your session to load your tools; the conversation is kept. ' : ''
  return `${how}${outcomes.map(agentSentence).join(' ')}`
}

const joined = (names: readonly string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`

/** The user's one quiet line in the chat: how the tools reached the agent, and what failed. */
export function userLine(outcomes: readonly ChangeOutcome[], restarted: boolean): string {
  const on = outcomes.filter((o) => o.change.on).map((o) => labelOf(o.change))
  const off = outcomes.filter((o) => !o.change.on).map((o) => labelOf(o.change))
  const failed = outcomes.filter((o) => o.ok === false && o.change.on)
  const parts = [on.length === 0 ? '' : `load ${joined(on)}`, off.length === 0 ? '' : `drop ${joined(off)}`]
  const what = parts.filter((part) => part !== '').join(' and ')
  const done = on.length === 0 ? 'removed' : 'tools added'
  const head = restarted ? `Restarted to ${what}; conversation kept` : `${joined([...on, ...off])} ${done}`
  const fails = failed.map((o) => `${labelOf(o.change)} did not connect: ${o.reason ?? 'no reason given'}`)
  return [head, ...fails].join('. ')
}
