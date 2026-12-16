import fs from 'node:fs'
import path from 'node:path'
import { withinFolder } from './path-within.js'
import { SHELL_STARTUP } from './sandbox-codex.js'
import { homeInside } from './sandbox-home.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/** The empty file Claude Code's shell startup files show, in a folder of the task's own. */
export const STARTUP_BLANK = path.join('shell-startup', 'empty')

/** The empty folder shown where the agent must add nothing its shell would run, beside it. */
export const STARTUP_NONE = path.join('shell-startup', 'none')

/** An empty, read-only folder of the task's own, made when missing. */
function emptyFolder(layout: SandboxLayout): string {
  const none = path.join(layout.taskDir, STARTUP_NONE)
  fs.mkdirSync(none, { recursive: true, mode: 0o700 })
  return none
}

/**
 * The shell's startup files in the home, empty and read-only, and Claude Code's shell snapshot
 * folder: its shell reads them before every command, so a function or trap written there would
 * run in place of an allowed one. Claude Code runs commands without a snapshot it cannot write.
 */
export function shellStartupLocks(layout: SandboxLayout): Mount[] {
  const blank = path.join(layout.taskDir, STARTUP_BLANK)
  fs.mkdirSync(path.dirname(blank), { recursive: true, mode: 0o700 })
  fs.closeSync(fs.openSync(blank, 'a', 0o600))
  const home = homeInside(layout)
  const snapshots: Mount = {
    kind: 'ro-bind',
    src: emptyFolder(layout),
    dest: path.join(home, '.claude', 'shell-snapshots'),
  }
  return [
    ...SHELL_STARTUP.map((name): Mount => ({ kind: 'ro-bind', src: blank, dest: path.join(home, name) })),
    snapshots,
  ]
}

/**
 * On Host network, folders on PATH under the sandbox's home that the host lacks, empty and
 * read-only: the agent could otherwise make one and put a program there that runs in place of the
 * one a rule allows. In its own network the shell runs unasked anyway, so installs may make them.
 */
export function pathLocks(layout: SandboxLayout): Mount[] {
  if (layout.network !== 'host') {
    return []
  }
  const home = homeInside(layout)
  const missing = layout.pathEnv
    .split(':')
    .filter((dir) => path.isAbsolute(dir) && withinFolder(dir, home) && dir !== home && !fs.existsSync(dir))
  if (missing.length === 0) {
    return []
  }
  const none = emptyFolder(layout)
  return [...new Set(missing.map((dir) => path.normalize(dir)))].map((dest): Mount => ({
    kind: 'ro-bind',
    src: none,
    dest,
  }))
}
