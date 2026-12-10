import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CONTAINER_PROXY_URL, DOCKER_ACCESS_RESTART, SANDBOX_DOCKER_SOCKET, type Task } from '@seti/shared'
import { findBinary } from './binaries.js'
import {
  endEngine,
  engineDirs,
  engineTarget,
  ensureEngine,
  type EngineFolders,
  type EngineTarget,
} from './containers/engine.js'
import { errorText } from './error-text.js'
import type { ContainersPlan } from './launch-plan.js'
import { scopeHost } from './memory-scope.js'
import { homeInside, ownHostFolders } from './sandbox-home.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/** Hosts containers reach directly rather than through the proxy: loopback and private networks. */
const NO_PROXY = 'localhost,127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,.internal,.local'

/** Where the docker CLI keeps its settings and buildx state: the agent's own /tmp. */
const CLI_DIR = '.docker'

/**
 * The docker CLI's settings, written at each sandbox start: they pass the proxy into every
 * container and build, so apt, pip and npm inside reach the allowlist like the agent does.
 */
function writeDockerConfig(tmp: string): void {
  const dir = path.join(tmp, CLI_DIR)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const proxy = { httpProxy: CONTAINER_PROXY_URL, httpsProxy: CONTAINER_PROXY_URL, noProxy: NO_PROXY }
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ proxies: { default: proxy } }, null, 2))
}

/** What a sandbox asks of the agent's engine: Docker's caps, and whether it may restart it. */
interface EngineRequest {
  plan: { docker?: ContainersPlan | null }
  /** True for the agent's own session, which starts while it is idle; others join what runs. */
  restartsEngine?: boolean
}

/** What decides what the agent's containers reach; a change to it restarts its engine. */
const engineAccess = (layout: SandboxLayout, readDirs: readonly string[]) =>
  JSON.stringify({
    cwd: layout.cwd,
    dirs: layout.dirs,
    readDirs,
    home: layout.homeAccess,
    workspace: layout.workspace ?? null,
    hidden: layout.hidden,
    ssh: layout.ssh !== undefined && layout.ssh !== null,
  })

/**
 * Starts the agent's container engine for its sandbox when its plan has Docker on; a sandbox of
 * the agent joins the engine that runs unless the agent's own session finds its access changed. A
 * maintenance sandbox never gets one. Resolves to where the agent's sandboxes join it, or null
 * without Docker. An engine that cannot start leaves the sandbox without Docker and the reason in
 * the engine's log, which the agent can read.
 */
export async function sandboxDocker(
  task: Pick<Task, 'id' | 'title'>,
  request: EngineRequest,
  layout: SandboxLayout,
  view: { mounts: readonly Mount[]; readDirs: readonly string[] },
): Promise<EngineTarget | null> {
  const plan = request.plan.docker
  if (layout.maintenance !== undefined || plan === undefined || plan === null) {
    return null
  }
  const host = await scopeHost()
  const own = { state: layout.taskDir, ...ownHostFolders(layout) }
  const log = path.join(engineDirs(own).tmp, 'engine.log')
  try {
    if (host === null) {
      throw new Error('this host has no systemd user scopes')
    }
    const scope = { host, taskId: task.id, kind: 'containers' as const, cap: plan.cap, cpu: plan.cpu }
    const { target, restarted } = await ensureEngine({
      task,
      folders: own,
      home: homeInside(layout),
      mounts: view.mounts,
      access: engineAccess(layout, view.readDirs),
      restart: request.restartsEngine === true,
      scope,
    })
    if (restarted) {
      fs.appendFileSync(log, `${DOCKER_ACCESS_RESTART}\n`)
    }
    writeDockerConfig(own.tmp)
    return target
  } catch (e) {
    fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 })
    fs.appendFileSync(log, `Seti could not start the agent's Docker engine: ${errorText(e)}\n`)
    process.stderr.write(`containers: task ${task.id} runs without Docker: ${errorText(e)}\n`)
    return null
  }
}

/** What a sandbox with Docker on runs docker with. */
export const DOCKER_ENV = {
  DOCKER_HOST: `unix://${SANDBOX_DOCKER_SOCKET}`,
  DOCKER_CONFIG: `${path.dirname(path.dirname(SANDBOX_DOCKER_SOCKET))}/${CLI_DIR}`,
}

/** Inside the engine's namespace the user is its root; the sandbox shows the user's own ids. */
const SAME_IDS = ['--uid', String(os.userInfo().uid), '--gid', String(os.userInfo().gid)]

/**
 * What starts a sandbox: bwrap alone, or with Docker on, bwrap from the engine's first user
 * namespace, beside the engine's own rather than inside it, and in its network, so container
 * root has no capability over it.
 */
export function engineEntry(taskId: string, engine: EngineTarget | null, bwrap: string): string[] {
  if (engine === null) {
    return [bwrap]
  }
  const target = engineTarget(taskId) ?? engine
  const namespaces = [`--user=/proc/${String(target.user)}/ns/user`, `--net=/proc/${String(target.net)}/ns/net`]
  return [findBinary('nsenter'), ...namespaces, '--preserve-credentials', bwrap, ...SAME_IDS]
}

/** Ends a removed agent's engine; storage a failed clean-up leaves is named on Seti's stderr. */
export async function endSandboxEngine(taskId: string, folders: EngineFolders): Promise<void> {
  const failed = await endEngine(taskId, folders)
  if (failed !== null) {
    process.stderr.write(`containers: task ${taskId} left some engine storage behind: ${failed}\n`)
  }
}
