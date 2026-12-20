import fs from 'node:fs'
import path from 'node:path'
import { codexChatgptLogin } from './codex-chatgpt.js'
import { homeInside } from './sandbox-home.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

export interface CodexMountOptions {
  managedLogin?: boolean
}

/** The variable a Codex agent's provider reads its key from: the key connection's placeholder. */
export const MODEL_KEY_ENV = 'SETI_MODEL_KEY'

/** Codex's home inside the agent's private home. */
export const CODEX_DIR = '.codex'

/** An empty folder in the task's state, shown read-only where Codex would read rules. */
export const EMPTY_DIR = 'empty'

/** An empty file in the task's state, shown read-only over each file Codex reads settings from. */
export const EMPTY_FILE = 'empty-file'

/** The user's own instructions for every Claude Code agent, which Codex agents read as theirs. */
const USER_INSTRUCTIONS = 'CLAUDE.md'

/** Where Codex reads the instructions it gives every session. */
const CODEX_INSTRUCTIONS = 'AGENTS.md'

/** Where Codex reads the machine's own settings, rules and skills. */
const HOST_CONFIG = '/etc/codex'

/**
 * Files in Codex's home that would change how a later session runs: its settings, the variables
 * it loads, its sign-in, the execution environments it sends commands to, and the instructions
 * it gives every session.
 */
const LOCKED_FILES = ['config.toml', '.env', 'auth.json', 'environments.toml', CODEX_INSTRUCTIONS, 'AGENTS.override.md']

/** Folders in Codex's home: command rules that run commands without asking, and agent roles. */
const LOCKED_DIRS = ['rules', 'agents']

/** What a shell started in the private home reads before every command Codex runs. */
export const SHELL_STARTUP = [
  ...['.zshenv', '.zprofile', '.zlogin', '.zlogout', '.zshrc'].flatMap((name) => [name, `${name}.zwc`]),
  '.bash_profile',
  '.bash_login',
  '.profile',
  '.bashrc',
  '.bash_logout',
]

/** The home's folder Codex reads skills under, read-only, holding only the user's own skills. */
const HOME_SKILLS = '.agents'

/** Where a Codex agent finds the user's skills, under its home. */
export const USER_SKILLS = path.join(HOME_SKILLS, 'skills')

/** The task's folder shown read-only at the home's skills folder, with a place for the user's. */
export const SKILLS_HOME = 'agents-home'

/** Codex's own skills folder, empty for each process so nothing written there reaches the next. */
const CODEX_SKILLS = 'skills'

/** The files and folders of a private home the sandbox covers; bwrap mounts only on what exists. */
export const codexMountPoints = (home: string): { files: string[]; dirs: string[] } => ({
  files: [
    ...LOCKED_FILES.map((name) => path.join(home, CODEX_DIR, name)),
    ...SHELL_STARTUP.map((name) => path.join(home, name)),
  ],
  dirs: [
    ...LOCKED_DIRS.map((name) => path.join(home, CODEX_DIR, name)),
    path.join(home, HOME_SKILLS),
    path.join(home, CODEX_DIR, CODEX_SKILLS),
  ],
})

/**
 * The home's skills folder: read-only, holding the user's own skills read-only when there are
 * any and the session is not bare; and Codex's own skills folder, a fresh one for each process.
 */
function skillMounts(layout: SandboxLayout): Mount[] {
  const home = homeInside(layout)
  const own = path.join(layout.claudeHome, 'skills')
  const mine: Mount[] =
    layout.maintenance?.bare !== true && fs.statSync(own, { throwIfNoEntry: false })?.isDirectory() === true
      ? [{ kind: 'ro-bind', src: own, dest: path.join(home, USER_SKILLS) }]
      : []
  return [
    { kind: 'ro-bind', src: path.join(layout.taskDir, SKILLS_HOME), dest: path.join(home, HOME_SKILLS) },
    ...mine,
    { kind: 'tmpfs', dest: path.join(home, CODEX_DIR, CODEX_SKILLS) },
  ]
}

/**
 * The user's own CLAUDE.md when it is a file, which a Codex agent reads as its global AGENTS.md;
 * none for a bare session, which gets none of the user's files.
 */
export function userInstructions(layout: SandboxLayout): string | null {
  if (layout.maintenance?.bare === true) {
    return null
  }
  const file = path.join(layout.claudeHome, USER_INSTRUCTIONS)
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true ? file : null
}

/**
 * Everything Codex or its shell reads that the agent could write to change how commands run or
 * are asked about, in this session or the next: empty and read-only. The machine's own Codex
 * settings are covered too, so only Seti's apply. The one file with content is the user's own
 * CLAUDE.md, read-only, as Codex's global instructions.
 */
export function codexLocks(
  layout: SandboxLayout,
  hostConfig = HOST_CONFIG,
  chatgpt = layout.managedLogin === true ? null : codexChatgptLogin(),
): Mount[] {
  const empty = path.join(layout.taskDir, EMPTY_DIR)
  const blank = path.join(layout.taskDir, EMPTY_FILE)
  const home = homeInside(layout)
  const { files } = codexMountPoints(home)
  const host: Mount[] = fs.existsSync(hostConfig) ? [{ kind: 'ro-bind', src: empty, dest: hostConfig }] : []
  const instructions = path.join(home, CODEX_DIR, CODEX_INSTRUCTIONS)
  const auth = path.join(home, CODEX_DIR, 'auth.json')
  const own = userInstructions(layout)
  const lock = (dest: string): Mount => {
    if (dest === auth && chatgpt !== null) {
      // Writable so Codex can store the tokens it refreshes; the user chose to share this sign-in.
      return { kind: 'bind', src: chatgpt, dest }
    }
    return { kind: 'ro-bind', src: dest === instructions ? (own ?? blank) : blank, dest }
  }
  return [
    // Not a mask: /dev/null in a user namespace cannot be opened, and Codex fails reading it.
    ...files.map(lock),
    ...LOCKED_DIRS.map((name): Mount => ({
      kind: 'ro-bind',
      src: empty,
      dest: path.join(home, CODEX_DIR, name),
    })),
    ...skillMounts(layout),
    ...host,
  ]
}
