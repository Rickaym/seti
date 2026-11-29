import type { Task } from '@seti/shared'
import { relayHost } from './codex-host.js'
import type { AcpShapes } from './runtimes/acp/session.js'
import type { SessionHost } from './runtimes/adapter.js'

/**
 * What Seti answers for an ACP agent's session until it ends. Its permission request shows only
 * a title, so a call of Seti's tools goes on there and Seti decides it on the control plane.
 */
export const acpHost = async (task: Task, session: AbortSignal): Promise<SessionHost<AcpShapes>> =>
  relayHost(task, session)
