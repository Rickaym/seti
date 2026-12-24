import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { NodeAnswer, NodeAsk, Task } from '@seti/shared'
import { tasks } from './db.js'
import { callHostServer, closeHostServers, isHostServer, openHostServers } from './host-relay.js'
import { scrubRelayedResult } from './output-scrub-task.js'
import { refusal } from './relay-gate.js'
import { CALL_ID_META, inProcessServer, type HostTool } from './runtimes/claude/tool-server.js'
import { forgetApproved, gateSessionCall, noteApproved } from './session-gate.js'
import { noteListedTools } from './tool-declarations.js'

/**
 * Builds the tools Seti serves a task's session itself, keyed by MCP server name.
 * @public
 */
export type SessionMcpServers = (
  task: Task,
) => Record<string, readonly HostTool[]> | Promise<Record<string, readonly HostTool[]>>

const factories: SessionMcpServers[] = []

/** @public */
export function registerSessionMcpServers(factory: SessionMcpServers): void {
  factories.push(factory)
}

/** How long one tool call may run; the agent's runtime cancels a call it stops waiting for. */
const CALL_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000

/** Each task's tool servers as its process was handed them, with a client that calls them. */
const served = new Map<string, Map<string, Client>>()

/** Serves the tools as an MCP server in this process and connects a client to it. */
async function connect(name: string, tools: readonly HostTool[]): Promise<Client> {
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
  await inProcessServer(name, tools).instance.connect(serverEnd)
  const client = new Client({ name: 'seti-node-link', version: '1.0.0' })
  await client.connect(clientEnd)
  return client
}

/** Closes the task's tool servers, as its process ended. */
export function forgetSessionTools(taskId: string): void {
  for (const client of served.get(taskId)?.values() ?? []) {
    void client.close()
  }
  served.delete(taskId)
  forgetApproved(taskId)
  closeHostServers(taskId)
}

/**
 * Notes that Seti allowed a call the agent's runtime asked about, so it runs when it reaches the
 * control plane with these arguments; a tool of a server Seti does not serve it is left out.
 */
export function noteSessionApproval(taskId: string, tool: string, input: unknown): void {
  const servers = [...(served.get(taskId)?.keys() ?? [])]
  if (servers.some((name) => tool.startsWith(`mcp__${name}__`))) {
    noteApproved(taskId, tool, input)
  }
}

/** The tools the task's process gets, by server, as the MCP servers list them. */
export async function listSessionTools(task: Task): Promise<NodeAnswer<'tools.list'>> {
  forgetSessionTools(task.id)
  const clients = new Map<string, Client>()
  served.set(task.id, clients)
  const servers: NodeAnswer<'tools.list'>['servers'] = []
  for (const factory of factories) {
    for (const [name, tools] of Object.entries(await factory(task))) {
      const client = await connect(name, tools)
      clients.set(name, client)
      servers.push({ name, tools: (await client.listTools()).tools })
    }
  }
  const hosted = await openHostServers(task, new Set(clients.keys()))
  hosted.forEach((server) => {
    noteListedTools(server.name, server.tools)
  })
  return { servers: [...servers, ...hosted.map((server) => ({ ...server, decided: true }))] }
}

/** Serves a session's tools again when this control plane restarted and its node did not. */
async function servedAgain(taskId: string): Promise<Map<string, Client> | undefined> {
  const task = await tasks.get(taskId)
  if (task !== undefined) {
    await listSessionTools(task)
  }
  return served.get(taskId)
}

/** Runs one relayed call, decided first: a server on the host in its relay, Seti's own here. */
async function relayCall(
  taskId: string,
  call: NodeAsk<'tool.call'>,
  signal: AbortSignal,
): Promise<NodeAnswer<'tool.call'>> {
  if (!served.has(taskId)) {
    await servedAgain(taskId)
  }
  if (isHostServer(taskId, call.server)) {
    return callHostServer(taskId, call, signal)
  }
  const client = served.get(taskId)?.get(call.server)
  if (client === undefined) {
    throw new Error(`The ${call.server} MCP server is not open for this agent; it opens with its next session.`)
  }
  const verdict = await gateSessionCall(taskId, call, signal)
  if (!verdict.allow) {
    return { result: refusal(verdict.message) }
  }
  const options = { signal, timeout: CALL_TIMEOUT_MS }
  const args = verdict.input ?? call.args
  const meta = call.call_id === undefined ? {} : { _meta: { [CALL_ID_META]: call.call_id } }
  return { result: await client.callTool({ name: call.tool, arguments: args, ...meta }, undefined, options) }
}

/**
 * Runs a tool of the task's process as the agent; a server it was never handed is refused. Seti
 * decides every call on the arguments it runs with before any server sees it, and the result is
 * scrubbed while the agent's Scrub output is on.
 */
export async function callSessionTool(
  taskId: string,
  call: NodeAsk<'tool.call'>,
  signal: AbortSignal,
): Promise<NodeAnswer<'tool.call'>> {
  const { result } = await relayCall(taskId, call, signal)
  return { result: await scrubRelayedResult(taskId, result) }
}
