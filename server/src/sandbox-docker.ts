import { SANDBOX_DOCKER_SOCKET } from '@seti/shared'
import { ensureEngine } from './containers/engine.js'
import type { ContainersPlan } from './launch-plan.js'
import { scopeHost } from './memory-scope.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/**
 * Starts the agent's container engine for its sandbox when its plan has Docker on, unless it
 * runs; a maintenance sandbox never gets one. Resolves to the pid whose user and network
 * namespaces the agent's sandboxes join, or null without Docker.
 */
export async function sandboxDocker(
  taskId: string,
  plan: ContainersPlan | null | undefined,
  layout: Pick<SandboxLayout, 'taskDir' | 'home' | 'maintenance'>,
  mounts: readonly Mount[],
): Promise<number | null> {
  if (layout.maintenance !== undefined || plan === undefined || plan === null) {
    return null
  }
  const host = await scopeHost()
  if (host === null) {
    throw new Error("The agent's Docker cannot start: this host has no systemd user scopes.")
  }
  const scope = { host, taskId, kind: 'containers' as const, cap: plan.cap, cpu: plan.cpu }
  return ensureEngine({ taskId, dir: layout.taskDir, home: layout.home, mounts, scope })
}

/** What a sandbox with Docker on runs docker with. */
export const DOCKER_ENV = { DOCKER_HOST: `unix://${SANDBOX_DOCKER_SOCKET}` }

/** The prefix that runs a sandbox inside the engine's user and network namespaces. */
export const joinEngine = (nsenter: string, pid: number) => [
  nsenter,
  '-t',
  String(pid),
  '-U',
  '-n',
  '--preserve-credentials',
]
