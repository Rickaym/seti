import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { agentPaths } from './agent-paths.js'
import {
  hasTerminalSetup,
  readTerminalFolders,
  TERMINAL_RC_DIR,
  TERMINAL_RC_SOURCE,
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

/** Where the terminal writes its tools' state, history and caches: a folder of the agent's own. */
export const TERMINAL_STATE_DIR = '/run/seti-terminal-state'

/** How the user's terminal in a sandboxed agent starts: shell, arguments, variables, mounts. */
export interface AgentTerminalLaunch {
  shell: string
  args: string[]
  env: Record<string, string>
  mounts: Mount[]
}

/** What a folder check reads now: the home, the hidden paths and what agents can write. */
export async function folderWorld(): Promise<FolderWorld> {
  const ctx = sandboxContext()
  return { ctx, policy: await sandboxPolicy.get(), writable: await agentWritable(ctx.home, await tasks.list()) }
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

/** Tools' state, caches and shell history in the terminal's own folder, never the agent's home. */
const STATE_ENV = {
  XDG_STATE_HOME: `${TERMINAL_STATE_DIR}/state`,
  XDG_CACHE_HOME: `${TERMINAL_STATE_DIR}/cache`,
  HISTFILE: `${TERMINAL_STATE_DIR}/history`,
  ZSH_COMPDUMP: `${TERMINAL_STATE_DIR}/zcompdump`,
}

/**
 * The terminal's start from the sandbox's variables once the user set anything up: their login
 * shell when it is zsh, with ZDOTDIR at Seti's loader, else bash with Seti's loader as its rc
 * file. The loaders, the user's file and each listed folder are mounted read-only for this one
 * shell, and its state goes to a folder of the agent's that no sandbox of the agent mounts. With
 * nothing set up it is a login shell in bash, as it always was.
 */
export async function agentTerminalLaunch(
  task: Task,
  base: Readonly<Record<string, string>>,
  login: string,
): Promise<AgentTerminalLaunch> {
  if (!hasTerminalSetup()) {
    return { shell: FALLBACK_SHELL, args: [...LOGIN_ARGS], env: { ...base }, mounts: [] }
  }
  writeLoaders()
  const { world, checks } = await checkedFolders()
  const state = path.join(agentPaths(task).state, 'terminal-state')
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  const mounts: Mount[] = [
    { kind: 'ro-bind', src: TERMINAL_RC_SOURCE, dest: TERMINAL_RC_DIR },
    { kind: 'bind', src: state, dest: TERMINAL_STATE_DIR },
    ...folderMounts(checks, world.ctx.home, base.HOME ?? world.ctx.home),
  ]
  const zsh = sandboxZsh(login)
  if (zsh !== null) {
    const env = { ...base, ...STATE_ENV, ZDOTDIR: `${TERMINAL_RC_DIR}/zsh` }
    return { shell: zsh, args: [...LOGIN_ARGS], env, mounts }
  }
  return {
    shell: FALLBACK_SHELL,
    args: ['--rcfile', `${TERMINAL_RC_DIR}/bashrc`, '-i'],
    env: { ...base, ...STATE_ENV },
    mounts,
  }
}
