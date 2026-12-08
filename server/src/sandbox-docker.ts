import type { DockerPlan } from '@seti/shared'
import { applyDockerGrant, DOCKER_ENV } from './docker/agents.js'
import { PORTS_HELPER } from './docker/ports.js'
import { folderIndex, withinFolder } from './path-within.js'
import { dockerHere } from './proxy-owner.js'
import { SANDBOX_RUN, type HostView, type SandboxLayout } from './sandbox-mounts.js'

type RootLayout = Pick<SandboxLayout, 'home' | 'setiHome' | 'claudeHome' | 'cwd' | 'dirs' | 'hidden' | 'workspace'>

/**
 * The agent's folders containers may bind: its working folder and added folders that no other
 * folder it can write holds, so it cannot swap one for a link between Seti's check and a mount.
 */
export function dockerRoots(layout: RootLayout, view: Pick<HostView, 'writable'>): string[] {
  const hidden = folderIndex([...layout.hidden, layout.setiHome, layout.claudeHome])
  const writable = [
    ...view.writable,
    ...(layout.workspace === undefined || layout.workspace === null ? [] : [layout.workspace]),
  ]
  return [...new Set([layout.cwd, ...layout.dirs])].filter(
    (root) =>
      !hidden.within(root) &&
      !writable.some((other) => other !== root && withinFolder(root, other)) &&
      !withinFolder(layout.home, root),
  )
}

/**
 * Opens the agent's guarded Docker socket for its sandbox when its plan has Docker on, and
 * closes one left open when it does not; a maintenance sandbox never gets one or closes one.
 */
export async function sandboxDocker(
  taskId: string,
  plan: DockerPlan | null,
  layout: SandboxLayout,
  view: Pick<HostView, 'writable'>,
): Promise<{ on: boolean; env: Record<string, string> }> {
  if (layout.maintenance !== undefined) {
    return { on: false, env: {} }
  }
  const grant =
    plan === null
      ? null
      : { ...plan, roots: dockerRoots(layout, view), hidden: [...layout.hidden, layout.setiHome, layout.claudeHome] }
  await dockerHere(taskId, grant, async () => applyDockerGrant(taskId, grant, SANDBOX_RUN))
  return grant === null ? { on: false, env: {} } : { on: true, env: { ...DOCKER_ENV } }
}

/** The line of a sandbox's init script that starts the port bridge's helper beside the agent. */
export const portsHelperLine = (setpriv: string) =>
  `${setpriv} --pdeathsig KILL ${process.execPath} ${SANDBOX_RUN}/${PORTS_HELPER} >/dev/null 2>&1 &`
