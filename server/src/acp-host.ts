import path from 'node:path'
import type { Task } from '@seti/shared'
import { decideByAsking, relayed } from './codex-host.js'
import { decidedServers } from './decided-servers.js'
import { nodeLink } from './node-link.js'
import { sandboxDirOf } from './owned-dirs.js'
import { gatedServers } from './relay-gate.js'
import type { AcpShapes } from './runtimes/acp/session.js'
import type { SessionHost } from './runtimes/adapter.js'
import { SANDBOX_RUN } from './sandbox-mounts.js'
import { openToolRelay, type RelayedServer } from './tool-relay.js'

/**
 * What Seti answers for an ACP agent's session until it ends: every call it asks about goes to
 * the control plane, and Seti's own tools reach it through the relay, where each call is decided
 * on the arguments it runs with, since the agent's own request shows only a title. A server the
 * control plane decides itself is decided there, once.
 */
export async function acpHost(task: Task, session: AbortSignal): Promise<SessionHost<AcpShapes>> {
  const { servers } = await nodeLink.ask(task.id, 'tools.list', {})
  const decided = decidedServers(servers)
  const decide = decideByAsking(task.id, session, decided)
  const place = { dir: path.join(sandboxDirOf(task.id), 'run'), seenAs: SANDBOX_RUN }
  // The control plane listed them with an MCP client of the server itself.
  const listed = servers as { name: string; tools: RelayedServer['tools'] }[]
  const all = relayed(task.id, listed)
  const gated = gatedServers(
    all.filter((server) => !decided.has(server.name)),
    decide,
  )
  const toolServers = await openToolRelay(
    place,
    [...gated, ...all.filter((server) => decided.has(server.name))],
    session,
  )
  return { decide, hooks: null, toolServers }
}
