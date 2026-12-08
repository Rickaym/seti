import fs from 'node:fs'
import path from 'node:path'
import { CONTAINER_PROXY_URL, SANDBOX_DOCKER_SOCKET } from '@seti/shared'
import { engineDirs, ensureEngine, type EngineTarget } from './containers/engine.js'
import { errorText } from './error-text.js'
import type { ContainersPlan } from './launch-plan.js'
import { scopeHost } from './memory-scope.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/** Hosts containers reach directly rather than through the proxy: loopback and private networks. */
const NO_PROXY = 'localhost,127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,.internal,.local'

/** Where the docker CLI keeps its settings and buildx state: the agent's own /tmp. */
const CLI_DIR = '.docker'

/**
 * The docker CLI's settings, written at each sandbox start: they pass the proxy into every
 * container and build, so apt, pip and npm inside reach the allowlist like the agent does.
 */
function writeDockerConfig(taskDir: string): void {
  const dir = path.join(taskDir, 'tmp', CLI_DIR)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const proxy = { httpProxy: CONTAINER_PROXY_URL, httpsProxy: CONTAINER_PROXY_URL, noProxy: NO_PROXY }
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ proxies: { default: proxy } }, null, 2))
}

/**
 * Starts the agent's container engine for its sandbox when its plan has Docker on, unless it runs
 * with this view; a maintenance sandbox never gets one. Resolves to where the agent's sandboxes
 * join it, or null without Docker. An engine that cannot start leaves the sandbox without Docker
 * and the reason in the engine's log, which the agent can read.
 */
export async function sandboxDocker(
  taskId: string,
  plan: ContainersPlan | null | undefined,
  layout: Pick<SandboxLayout, 'taskDir' | 'home' | 'maintenance'>,
  mounts: readonly Mount[],
): Promise<EngineTarget | null> {
  if (layout.maintenance !== undefined || plan === undefined || plan === null) {
    return null
  }
  const host = await scopeHost()
  try {
    if (host === null) {
      throw new Error('this host has no systemd user scopes')
    }
    const scope = { host, taskId, kind: 'containers' as const, cap: plan.cap, cpu: plan.cpu }
    const target = await ensureEngine({ taskId, dir: layout.taskDir, home: layout.home, mounts, scope })
    writeDockerConfig(layout.taskDir)
    return target
  } catch (e) {
    const log = path.join(engineDirs(layout.taskDir).tmp, 'engine.log')
    fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 })
    fs.appendFileSync(log, `Seti could not start the agent's Docker engine: ${errorText(e)}\n`)
    process.stderr.write(`containers: task ${taskId} runs without Docker: ${errorText(e)}\n`)
    return null
  }
}

/** What a sandbox with Docker on runs docker with. */
export const DOCKER_ENV = {
  DOCKER_HOST: `unix://${SANDBOX_DOCKER_SOCKET}`,
  DOCKER_CONFIG: `${path.dirname(path.dirname(SANDBOX_DOCKER_SOCKET))}/${CLI_DIR}`,
}

/**
 * The prefix that starts a sandbox from the engine's first user namespace, beside the engine's
 * own rather than inside it, and in its network: container root has no capability over it.
 */
export const joinEngine = (nsenter: string, target: EngineTarget) => [
  nsenter,
  `--user=/proc/${String(target.user)}/ns/user`,
  `--net=/proc/${String(target.net)}/ns/net`,
  '--preserve-credentials',
]
