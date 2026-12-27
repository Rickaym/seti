import { randomBytes } from 'node:crypto'
import { SHARED_TOOL_SERVER, type Task, type ToolCall } from '@seti/shared'
import { endAudited } from './audited-calls.js'
import { sandboxed } from './aws-access.js'
import { decideRelayedCall } from './codex-decide.js'
import { runtimePins } from './integration-registry.js'
import { startHostProcess, type HostProcess } from './mcp-host-process.js'
import { fingerprint, hostedEntries, type HostEntry } from './mcp-host.js'
import { taskDeniedServers } from './mcp-selection.js'
import { nativeProcess } from './native-runtime.js'
import { gatedServers } from './relay-gate.js'
import { scrubValue } from './scrub.js'
import type { RelayedServer } from './tool-relay.js'

/** A host server as one agent session gets it: every call decided by Seti before it runs. */
interface Hosted {
  process: HostProcess
  gated: RelayedServer
  /** The pin of the config entry the process was started from. */
  pin: string
}

/** Each task's host servers, by name, for the session its process was handed them in. */
const open = new Map<string, Map<string, Hosted>>()

/** Stops the task's host servers, as its session ended. */
export function closeHostServers(taskId: string): void {
  for (const hosted of open.get(taskId)?.values() ?? []) {
    hosted.process.close()
  }
  open.delete(taskId)
}

/** The host servers a sandboxed task's selection gives it, leaving out names Seti serves itself. */
async function entriesFor(task: Task, taken: ReadonlySet<string>): Promise<HostEntry[]> {
  if (!(await sandboxed(task))) {
    return []
  }
  const denied = new Set(await taskDeniedServers(task.id))
  return (await hostedEntries()).filter(
    (entry) => !denied.has(entry.name) && !taken.has(entry.name) && entry.name !== SHARED_TOOL_SERVER,
  )
}

/**
 * Starts the task's host servers for its new session and lists their tools. A server that does
 * not start is left out of the session, and the audit log says why.
 */
export async function openHostServers(
  task: Task,
  taken: ReadonlySet<string>,
): Promise<{ name: string; tools: HostProcess['tools'] }[]> {
  closeHostServers(task.id)
  const servers = new Map<string, Hosted>()
  open.set(task.id, servers)
  const session = `host-${randomBytes(4).toString('hex')}`
  const attach = (entry: { name: string }, started: HostProcess, pin: string) => {
    const relayed: RelayedServer = { name: entry.name, tools: started.tools, call: started.call }
    const decide = async (call: ToolCall, signal: AbortSignal) => decideRelayedCall(task.id, call, signal)
    const ended = (callId: string, ok: boolean) => void endAudited(task.id, callId, ok ? 'done' : 'failed')
    const [gated] = gatedServers([relayed], decide, `${session}-${entry.name}`, ended)
    if (gated !== undefined) {
      servers.set(entry.name, { process: started, gated, pin })
    }
  }
  const reserved = new Set(taken)
  if (await sandboxed(task)) {
    for (const pin of await runtimePins()) {
      if (reserved.has(pin.name) || pin.name === SHARED_TOOL_SERVER) {
        continue
      }
      reserved.add(pin.name)
      const process = await nativeProcess(task.id, pin)
      if (process !== null) {
        attach(pin, process, pin.revision)
      }
    }
  }
  for (const entry of await entriesFor(task, reserved)) {
    const process = await startHostProcess(task.id, entry).catch(() => null)
    if (process !== null) {
      attach(entry, process, fingerprint(entry))
    }
  }
  return [...servers.entries()].map(([name, { process }]) => ({ name, tools: process.tools }))
}

/** True when the task's session has this server running on the host. */
export const isHostServer = (taskId: string, server: string) => open.get(taskId)?.has(server) === true

/** The pin of the entry the task's session started this host server from; null when none runs. */
export const hostServerPin = (taskId: string, server: string): string | null =>
  open.get(taskId)?.get(server)?.pin ?? null

/**
 * Runs a read for Seti itself on the task's open host server: only a tool that server's own
 * listing marks read-only, never a send, and the result passes the secret scrubber.
 */
export async function callHostRead(
  taskId: string,
  call: { server: string; tool: string; args: Record<string, unknown> },
  signal: AbortSignal,
): Promise<unknown> {
  const hosted = open.get(taskId)?.get(call.server)
  const listed = hosted?.process.tools.find((tool) => tool.name === call.tool)
  // MCP gives destructiveHint meaning only for tools that are not read-only.
  if (hosted === undefined || listed?.annotations?.readOnlyHint !== true) {
    throw new Error(`Seti reads only a tool ${call.server} lists as read-only`)
  }
  return scrubValue(await hosted.process.read(call.tool, call.args, signal))
}

/**
 * Runs one call of a host server: Seti decides it on these arguments first, and the result
 * passes the secret scrubber like any tool result. A host path a result names stays a string.
 */
export async function callHostServer(
  taskId: string,
  call: { server: string; tool: string; args: Record<string, unknown> },
  signal: AbortSignal,
): Promise<{ result: unknown }> {
  const hosted = open.get(taskId)?.get(call.server)
  if (hosted === undefined) {
    throw new Error(`The ${call.server} MCP server is not open for this agent; it opens with its next session.`)
  }
  return { result: scrubValue(await hosted.gated.call(call.tool, call.args, signal)) }
}
