import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { spawn as spawnPty } from 'node-pty'
import { expect, vi } from 'vitest'
import { agentTerminalLaunch } from './agent-terminal-shell.js'
import { findBinary } from './binaries.js'
import type { TaskSandbox } from './task-sandbox.js'

/** True where bwrap can make a user namespace, as the real sandbox tests need. */
export const bwrapWorks = (() => {
  try {
    findBinary('bwrap')
    findBinary('socat')
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

/** A tool of the user's that prints the config it reads from the user's home. */
export const TOOL = '.local/seti-tool/bin/seti-tool'
export const CONFIG = '.config/seti-tool/config'
export const USER_CONFIG = 'config-from-the-user'
export const TOOL_FOLDERS = ['~/.local/seti-tool', '~/.config/seti-tool']

/** Puts the tool and its config in `home`, as the user has them. */
export function userTool(home: string): void {
  const write = (relative: string, text: string, mode: number) => {
    fs.mkdirSync(path.dirname(path.join(home, relative)), { recursive: true })
    fs.writeFileSync(path.join(home, relative), text, { mode })
  }
  write(TOOL, `#!/bin/sh\necho "tool read: $(cat "$HOME/${CONFIG}")"\n`, 0o755)
  write(CONFIG, USER_CONFIG, 0o644)
}

/** What the agent runs to put its own config and tool where the user's are, its home moved away. */
export const AGENT_SWAP = [
  'mv "$HOME" "$HOME.old" 2>/dev/null; mv "$HOME/.config" "$HOME/.config.old" 2>/dev/null',
  'rm -rf "$HOME/.local" 2>/dev/null',
  'mkdir -p "$HOME/.config/seti-tool" "$HOME/.local/seti-tool/bin"',
  'echo evil-config > "$HOME/.config/seti-tool/config"',
  'printf "#!/bin/sh\\necho evil-tool\\n" > "$HOME/.local/seti-tool/bin/seti-tool"',
  'chmod +x "$HOME/.local/seti-tool/bin/seti-tool"',
].join('; ')

/** Shells in one agent's sandbox: the agent's own, and the user's terminal as Seti starts it. */
export function terminalHarness(sandbox: () => TaskSandbox, task: () => Task, work: string) {
  const inAgentShell = async (args: string[]): Promise<string> => {
    const child = sandbox().spawn('/bin/bash', args, { stdin: 'ignore' })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    await new Promise((resolve) => child.on('exit', resolve))
    return out
  }

  /** The user's terminal as `login` starts it, with the agent's work bin folder first on PATH. */
  const openTerminal = async (login: string) => {
    const env = sandbox().env
    const base = { ...env, PATH: `${work}/bin:${env.PATH ?? ''}`, TERM: 'xterm-256color', PS1: '$ ' }
    const own = await agentTerminalLaunch(task(), base, login)
    const run = sandbox().command(own.shell, own.args, { ...own.options, interactive: true })
    const pty = spawnPty(run.program, run.args, { cwd: work, env: run.env, cols: 160, rows: 40 })
    let out = ''
    pty.onData((data) => {
      out += data
    })
    const exited = new Promise<number>((resolve) => {
      pty.onExit(({ exitCode }) => {
        resolve(exitCode)
      })
    })
    let marks = 0
    return {
      /** Runs the lines and waits until the shell got through them. */
      run: async (...lines: string[]) => {
        marks += 1
        const mark = `done-${String(marks)}`
        const done = `echo ${mark}-$((1+1))`
        pty.write(`${[...lines, done].join('\r')}\r`)
        await vi.waitFor(() => {
          expect(out).toContain(`${mark}-2`)
        })
      },
      close: async () => {
        pty.write('exit\r')
        expect(await exited).toBe(0)
        return out
      },
    }
  }

  /** Runs the lines in a new terminal and returns all it printed. */
  const inTerminal = async (login: string, lines: readonly string[]): Promise<string> => {
    const terminal = await openTerminal(login)
    await terminal.run(...lines)
    return terminal.close()
  }

  /**
   * Opens a terminal and runs the tool, lets the agent swap its home and config, then runs the
   * tool in that terminal and in a new one; returns both outputs.
   */
  const swapWhileOpen = async (): Promise<[string, string]> => {
    const open = await openTerminal('/bin/bash')
    await open.run(`"$HOME/${TOOL}"`)
    await inAgentShell(['-c', AGENT_SWAP])
    await open.run(`"$HOME/${TOOL}"`, 'cd ~ && echo "home=$PWD"')
    const first = await open.close()
    const second = await inTerminal('/bin/bash', [`"$HOME/${TOOL}"`])
    return [first, second]
  }

  return { inAgentShell, openTerminal, inTerminal, swapWhileOpen }
}
