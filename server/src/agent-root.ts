import fs from 'node:fs'
import path from 'node:path'
import { agentPaths, newAgentRoot, writableBindOf, type AgentRef } from './agent-paths.js'
import { AGENTS_ROOT } from './config.js'
import { makeOwnedDir } from './owned-dirs.js'
import { SSH_AGENT_SOCKET } from './ssh-agent.js'
import { wakeFile } from './ssh-master-wake.js'

/** The entries of `rw/` the agent can rename, which Seti checks before it uses them. */
const RW_ENTRIES = ['home', 'tmp', 'work'] as const

/** The bytes a Unix socket path takes; the root holds the agent's proxy and ssh-agent sockets. */
const SOCKET_PATH_MAX = 107

/**
 * Makes a new agent's root in the agents root, mode 700: `rw/` holding its home, /tmp and working
 * folder, then `files/`, `run/`, `ssh/` and `secrets/` beside it. Returns the root. Refuses an
 * agents root so deep that the agent's sockets in its root would not fit a socket path.
 */
export function createAgentRoot(taskId: string): string {
  const deep = socketDepthProblem(taskId)
  if (deep !== null) {
    throw new Error(deep)
  }
  const root = makeOwnedDir('agents', taskId)
  const folders = agentPaths({ id: taskId, root })
  const rw = writableBindOf({ id: taskId, root }) ?? path.join(root, 'rw')
  const { files, run, ssh, secrets } = folders
  for (const dir of [rw, ...RW_ENTRIES.map((name) => path.join(rw, name)), files, run, ssh, secrets]) {
    fs.mkdirSync(dir, { mode: 0o700 })
  }
  return root
}

/** Why the agent's root would be too deep for its sockets, or null when they fit. */
export function socketDepthProblem(taskId: string): string | null {
  const paths = agentPaths({ id: taskId, root: newAgentRoot(taskId) })
  const sockets = [path.join(paths.sshAgent, SSH_AGENT_SOCKET), wakeFile(paths.sshMux, 'x')]
  return sockets.some((socket) => Buffer.byteLength(socket) > SOCKET_PATH_MAX)
    ? `${AGENTS_ROOT} is too deep for an agent's sockets; set SETI_AGENTS_ROOT to a shorter path`
    : null
}

/** The working folder of a rooted agent, `rw/work`, where it starts. */
export const rootWorkFolder = (root: string) => path.join(root, 'rw', 'work')

/**
 * Why the rooted agent's `rw/` and its home, /tmp and working folder are not each a real folder,
 * or null when they are, or when the agent has no root. The agent can rename those three and
 * plant a symlink in their place, so Seti checks them before every start and host-side use.
 */
export function rootEntriesProblem(agent: AgentRef): string | null {
  const rw = writableBindOf(agent)
  if (rw === null) {
    return null
  }
  for (const dir of [rw, ...RW_ENTRIES.map((name) => path.join(rw, name))]) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (stat === undefined) {
      return `${dir} is missing`
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return `${dir} is not a plain folder`
    }
  }
  return null
}

/**
 * What an unsandboxed rooted agent's processes start with besides the server's environment: its
 * /tmp in its root, as in the sandbox, so what it leaves there counts and is swept with the root.
 */
export const hostRootEnv = (agent: AgentRef): Record<string, string> =>
  agent.root === null ? {} : { TMPDIR: agentPaths(agent).tmp }

/** The folders of a rooted agent's root its sandbox may mount: `rw/` and `files/`; none without. */
export function ownInRoot(agent: AgentRef): string[] {
  const rw = writableBindOf(agent)
  return rw === null ? [] : [rw, agentPaths(agent).files]
}

/**
 * Makes a rooted agent's /tmp again, mode 700, when it is simply missing inside a real `rw/`,
 * as an older clean left some; anything else in its place still refuses the start. True when
 * it did.
 */
export function restoreMissingTmp(agent: AgentRef): boolean {
  const rw = writableBindOf(agent)
  const rwStat = rw === null ? undefined : fs.lstatSync(rw, { throwIfNoEntry: false })
  if (rw === null || rwStat?.isDirectory() !== true) {
    return false
  }
  const tmp = path.join(rw, 'tmp')
  if (fs.lstatSync(tmp, { throwIfNoEntry: false }) !== undefined) {
    return false
  }
  fs.mkdirSync(tmp, { mode: 0o700 })
  fs.chmodSync(tmp, 0o700)
  return true
}

/** Throws when a rooted agent's own folders are not plain folders; see rootEntriesProblem. */
export function requireRootEntries(agent: AgentRef): void {
  const problem = rootEntriesProblem(agent)
  if (problem !== null) {
    throw new Error(`Seti will not start this agent: ${problem}. Move it aside and start the agent again.`)
  }
}
