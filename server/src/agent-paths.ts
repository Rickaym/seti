import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { AGENTS_ROOT } from './config.js'
import { sandboxDirOf, scratchDirOf } from './owned-dirs.js'
import { SECRETS, workspaceDir } from './workspace/dir.js'

/** What decides where an agent's folders are: its id, and its root once it has one. */
export type AgentRef = Pick<Task, 'id' | 'root'>

/** Every folder Seti keeps for one agent, besides its working directory. */
export interface AgentPaths {
  /** The folder holding all the others; null for an agent in the older layout. */
  root: string | null
  /** Documents and Seti's files, the agent's `$SETI_WORKSPACE`. */
  files: string
  /** An unsandboxed agent's secrets, one file each; never bound, served or archived. */
  secrets: string
  /** Where Seti keeps the agent's sandbox state, such as its certificate database and engine. */
  state: string
  /** The sandbox's private home. */
  home: string
  /** The sandbox's private /tmp. */
  tmp: string
  /** Run files the sandbox reads and Seti writes: the proxy socket, environment and loopback. */
  run: string
  /** The sandbox's ssh configuration and known hosts. */
  ssh: string
  /** The folder of the agent's ssh-agent socket. */
  sshAgent: string
  /** The config and host list of the masters that log in to password hosts; never in the sandbox. */
  sshMaster: string
  /** The folder of the masters' sockets, read-only in the sandbox. */
  sshMux: string
  /** The folder of the ssh-agent the masters use for key jump hosts; never in the sandbox. */
  sshJumps: string
  /** A maintenance session's own sandbox state, such as a dream's. */
  maintenance: string
}

/** The root a new agent with this id gets. */
export const newAgentRoot = (taskId: string) => path.join(AGENTS_ROOT, taskId)

const RW = 'rw'

function stateFolders(state: string) {
  const at = (name: string) => path.join(state, name)
  return {
    state,
    run: at('run'),
    ssh: at('ssh'),
    sshAgent: at('ssh-agent'),
    sshMaster: at('ssh-master'),
    sshMux: at('ssh-mux'),
    sshJumps: at('ssh-jumps'),
    maintenance: at('maintenance'),
  }
}

/** Every folder of the agent: under its root, or where the older layout keeps them without one. */
export function agentPaths(agent: AgentRef): AgentPaths {
  if (typeof agent.root !== 'string') {
    const files = workspaceDir(agent.id)
    const state = sandboxDirOf(agent.id)
    const own = { home: path.join(state, 'home'), tmp: path.join(state, 'tmp') }
    return { root: null, files, secrets: path.join(files, SECRETS), ...own, ...stateFolders(state) }
  }
  const { root } = agent
  const rw = path.join(root, RW)
  const own = { home: path.join(rw, 'home'), tmp: path.join(rw, 'tmp') }
  return { root, files: path.join(root, 'files'), secrets: path.join(root, 'secrets'), ...own, ...stateFolders(root) }
}

/**
 * The agent's folders when only its id is at hand and the database is not, as in the process that
 * runs proxies: a root in the agents root counts, since Seti makes every root there.
 */
export function agentPathsOnDisk(taskId: string): AgentPaths {
  const root = newAgentRoot(taskId)
  const made = fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory() === true
  return agentPaths({ id: taskId, root: made ? root : null })
}

/** The one folder the sandbox binds writable, holding home, tmp and work; null without a root. */
export const writableBindOf = (agent: AgentRef): string | null =>
  typeof agent.root === 'string' ? path.join(agent.root, RW) : null

/** The working-directory folder Seti made for the agent; null when it works in one of the user's. */
export function workFolderOf(task: Pick<Task, 'id' | 'root' | 'cwd' | 'dirs'>): string | null {
  if (typeof task.root === 'string') {
    return path.join(task.root, RW, 'work')
  }
  return scratchDirOf(task)
}
