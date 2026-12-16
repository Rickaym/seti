import fs from 'node:fs'
import path from 'node:path'
import { SHELL_STARTUP } from './sandbox-codex.js'
import { homeInside } from './sandbox-home.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/** The empty file Claude Code's shell startup files show, in a folder of the task's own. */
export const STARTUP_BLANK = path.join('shell-startup', 'empty')

/**
 * The shell's startup files in the home, empty and read-only: Claude Code's shell reads them
 * before every command, so a function or trap written there would run in place of an allowed one.
 */
export function shellStartupLocks(layout: SandboxLayout): Mount[] {
  const blank = path.join(layout.taskDir, STARTUP_BLANK)
  fs.mkdirSync(path.dirname(blank), { recursive: true, mode: 0o700 })
  fs.closeSync(fs.openSync(blank, 'a', 0o600))
  const home = homeInside(layout)
  return SHELL_STARTUP.map((name): Mount => ({ kind: 'ro-bind', src: blank, dest: path.join(home, name) }))
}
