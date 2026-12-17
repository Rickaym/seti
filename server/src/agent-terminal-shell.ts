import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { agentPaths, type AgentRef } from './agent-paths.js'
import {
  hasTerminalSetup,
  readTerminalFolders,
  TERMINAL_RC_DIR,
  TERMINAL_RC_SOURCE,
  TERMINAL_STATE_DIR,
  writeLoaders,
} from './agent-terminal-files.js'
import {
  agentWritable,
  checkFolder,
  folderMounts,
  type FolderCheck,
  type FolderWorld,
} from './agent-terminal-folders.js'
import { tasks } from './db.js'
import { withinFolder } from './path-within.js'
import type { Mount } from './sandbox-mounts.js'
import { sandboxContext } from './session-options.js'
import { sandboxPolicy } from './store/sandbox.js'
import { FALLBACK_SHELL, LOGIN_ARGS } from './terminal-io.js'

/** How the user's terminal in a sandboxed agent starts: shell, arguments and its own view. */
export interface AgentTerminalLaunch {
  shell: string
  args: string[]
  options: {
    env: Record<string, string>
    /** Its home and /tmp, in place of the agent's. */
    replace: Mount[]
    mounts: Mount[]
    /** What the sandbox mounts beneath the agent's home, shown beneath the terminal's. */
    rehome?: { from: string; to: string }
  }
}

/** The agent's folder for its terminals' history, state, caches, /tmp and sockets. */
export const terminalStateDir = (agent: AgentRef) => path.join(agentPaths(agent).state, 'terminal-state')

/** What a folder check reads now: the home, hidden paths, what agents write, who runs outside. */
export async function folderWorld(): Promise<FolderWorld> {
  const ctx = sandboxContext()
  const [policy, agents] = await Promise.all([sandboxPolicy.get(), tasks.list()])
  return {
    ctx,
    policy,
    writable: await agentWritable(ctx.home, agents),
    unsandboxed: agents.filter((task) => !policy.enabled || !task.sandbox).length,
  }
}

/** The user's listed folders, each checked against what agents can reach now. */
export async function checkedFolders(): Promise<{ world: FolderWorld; checks: FolderCheck[] }> {
  const world = await folderWorld()
  return { world, checks: readTerminalFolders().map((given) => checkFolder(given, world)) }
}

/** The user's login shell when it is zsh from the system, which the sandbox shows; else null. */
function sandboxZsh(login: string): string | null {
  if (path.basename(login) !== 'zsh') {
    return null
  }
  try {
    return withinFolder(fs.realpathSync(login), '/usr') ? login : null
  } catch {
    return null
  }
}

/** Tools' state, caches, history and temporary files in the terminal's own folder. */
const STATE_ENV = {
  XDG_STATE_HOME: `${TERMINAL_STATE_DIR}/state`,
  XDG_CACHE_HOME: `${TERMINAL_STATE_DIR}/cache`,
  HISTFILE: `${TERMINAL_STATE_DIR}/history`,
  ZSH_COMPDUMP: `${TERMINAL_STATE_DIR}/zcompdump`,
  TMPDIR: '/tmp',
}

/** The variables with every path in the agent's home, PATH's entries too, in the terminal's home. */
function rebased(env: Readonly<Record<string, string>>, from: string, to: string): Record<string, string> {
  const moved = (part: string) => (withinFolder(part, from) ? path.join(to, path.relative(from, part)) : part)
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    out[name] = value.split(':').map(moved).join(':')
  }
  return { ...out, HOME: to }
}

/** The terminal's own folder on the host, with its /tmp and socket folder, made when missing. */
function stateFolder(task: Task): string {
  const state = terminalStateDir(task)
  for (const dir of [state, path.join(state, 'tmp'), path.join(state, 'run')]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  return state
}

/**
 * The terminal's start from the sandbox's variables once the user set anything up. Its home is a
 * tmpfs at the user's home path, which no folder the agent writes holds, with the listed paths
 * read-only and what the sandbox mounts beneath the agent's home (ssh, toolchains, runtime
 * files), and none of the agent's private home; work folders stay at their own paths, and its
 * /tmp and sockets are its own too. The shell is the user's zsh with ZDOTDIR at Seti's loader, or
 * bash with Seti's loader as its rc file. With nothing set up it is a bash login shell as before.
 */
export async function agentTerminalLaunch(
  task: Task,
  base: Readonly<Record<string, string>>,
  login: string,
): Promise<AgentTerminalLaunch> {
  if (!hasTerminalSetup()) {
    return { shell: FALLBACK_SHELL, args: [...LOGIN_ARGS], options: { env: { ...base }, replace: [], mounts: [] } }
  }
  writeLoaders()
  const { world, checks } = await checkedFolders()
  const state = stateFolder(task)
  const home = world.ctx.home
  const from = base.HOME ?? home
  const folders = folderMounts(checks, home, home)
  const replace: Mount[] = [
    { kind: 'bind', src: path.join(state, 'tmp'), dest: '/tmp' },
    { kind: 'tmpfs', dest: home },
  ]
  const mounts: Mount[] = [
    { kind: 'ro-bind', src: TERMINAL_RC_SOURCE, dest: TERMINAL_RC_DIR },
    { kind: 'bind', src: state, dest: TERMINAL_STATE_DIR },
    ...folders,
  ]
  const ownInputrc = folders.some((mount) => mount.dest === path.join(home, '.inputrc'))
  const inputrc = ownInputrc ? {} : { INPUTRC: `${TERMINAL_RC_DIR}/inputrc` }
  const env = { ...rebased(base, from, home), ...STATE_ENV, ...inputrc }
  const view = { replace, mounts, rehome: { from, to: home } }
  const zsh = sandboxZsh(login)
  if (zsh !== null) {
    return {
      shell: zsh,
      args: [...LOGIN_ARGS],
      options: { ...view, env: { ...env, ZDOTDIR: `${TERMINAL_RC_DIR}/zsh` } },
    }
  }
  return { shell: FALLBACK_SHELL, args: ['--rcfile', `${TERMINAL_RC_DIR}/bashrc`, '-i'], options: { ...view, env } }
}
