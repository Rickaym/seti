import fs from 'node:fs'
import path from 'node:path'
import { DOCKER_SOCKET_FILE, SANDBOX_DOCKER_SOCKET, type DockerGrant } from '@seti/shared'
import { sandboxDirOf } from '../owned-dirs.js'
import { daemonPolicy } from './daemon-policy.js'
import { daemonSocket } from './daemon.js'
import { PORTS_HELPER, PORTS_SOCKET, portsHelper, startPortsBridge, type PortsBridge } from './ports.js'
import { startDockerProxy, type DockerProxy } from './proxy.js'

interface Open {
  grant: DockerGrant
  proxy: DockerProxy
  ports: PortsBridge
}

const open = new Map<string, Open>()
const runDir = (taskId: string) => path.join(sandboxDirOf(taskId), 'run')

/** Where the sandbox's helper finds the bridge, as the sandbox sees its run folder. */
const sandboxPath = (runInside: string, name: string) => path.posix.join(runInside, name)

async function start(taskId: string, grant: DockerGrant, runInside: string): Promise<Open> {
  const dir = runDir(taskId)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const daemon = daemonSocket()
  const entry: Partial<Open> & { grant: DockerGrant } = { grant }
  const policy = daemonPolicy(taskId, () => entry.grant, daemon)
  fs.writeFileSync(path.join(dir, PORTS_HELPER), portsHelper(sandboxPath(runInside, PORTS_SOCKET)), { mode: 0o600 })
  const proxy = await startDockerProxy(path.join(dir, DOCKER_SOCKET_FILE), daemon, policy)
  const ports = await startPortsBridge(path.join(dir, PORTS_SOCKET), taskId, daemon).catch(async (e: unknown) => {
    await proxy.close()
    throw e
  })
  return Object.assign(entry, { proxy, ports })
}

/**
 * Opens, updates or with null closes the agent's guarded Docker socket and its port bridge in
 * its sandbox's run folder. A running socket takes a new grant at once.
 */
export async function applyDockerGrant(taskId: string, grant: DockerGrant | null, runInside: string): Promise<void> {
  const current = open.get(taskId)
  if (grant === null) {
    open.delete(taskId)
    if (current !== undefined) {
      current.ports.close()
      await current.proxy.close()
    }
    return
  }
  if (current !== undefined) {
    current.grant = grant
    return
  }
  open.set(taskId, await start(taskId, grant, runInside))
}

/** Whether the agent's sandbox has a guarded socket open in this process. */
export const dockerOpen = (taskId: string) => open.has(taskId)

/** The environment a sandbox with Docker on starts with: the classic builder, Seti's socket. */
export const DOCKER_ENV = { DOCKER_HOST: `unix://${SANDBOX_DOCKER_SOCKET}`, DOCKER_BUILDKIT: '0' } as const
