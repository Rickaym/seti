import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { spawn as spawnPty } from 'node-pty'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentPaths } from './agent-paths.js'
import {
  saveTerminalAliases,
  saveTerminalFolders,
  TERMINAL_RC_DIR,
  TERMINAL_SETUP_DIR,
  TERMINAL_STATE_DIR,
} from './agent-terminal-files.js'
import { agentTerminalLaunch, terminalStateDir } from './agent-terminal-shell.js'
import { findBinary } from './binaries.js'
import { CLAUDE_HOME } from './config.js'
import { tasks } from './db.js'
import { sandboxPlanFor } from './launch-plan.js'
import './runner.js'
import type * as SessionOptions from './session-options.js'
import { sandboxContext } from './session-options.js'
import { sandboxPolicy } from './store/sandbox.js'
import { removeTaskSandbox, taskSandbox, type TaskSandbox } from './task-sandbox.js'

/** The user's home of this test, with a tool and its config in it. */
const root = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const nodeOs = await import('node:os')
  return nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'seti-agent-terminal-')))
})
const home = path.join(root, 'home')

vi.mock('./session-options.js', async (importOriginal) => {
  const actual = await importOriginal<typeof SessionOptions>()
  return { ...actual, sandboxContext: () => ({ ...actual.sandboxContext(), home }) }
})

const available = (() => {
  try {
    findBinary('bwrap')
    findBinary('socat')
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

const ALIASES = [
  "alias seti_alias='echo alias-works'",
  'seti_marker() { echo marked; }',
  'export SETI_ALIASES_MARK=from-aliases',
  'this_is_not_a_command',
  '',
].join('\n')

const TOOL = '.local/seti-tool/bin/seti-tool'
const CONFIG = '.config/seti-tool/config'

/** What a shell without the setup prints for each marker. */
const PROBE = [
  'type -t seti_alias || echo no-alias',
  'type -t seti_marker || echo no-function',
  'echo "mark=${SETI_ALIASES_MARK-none}"',
  `ls ${TERMINAL_RC_DIR} 2>/dev/null || echo no-rc-folder`,
  `ls ${TERMINAL_STATE_DIR} 2>/dev/null || echo no-state-folder`,
  `test -x "$HOME/${TOOL}" || echo no-tool`,
  `grep -qs seti_marker "${TERMINAL_SETUP_DIR}/rc/aliases.sh" || echo no-host-file`,
].join('; ')

function user(relative: string, text: string, mode = 0o644): void {
  fs.mkdirSync(path.dirname(path.join(home, relative)), { recursive: true })
  fs.writeFileSync(path.join(home, relative), text, { mode })
}

describe.skipIf(!available)("a sandboxed agent's terminal with the user's setup", () => {
  const work = path.join(root, 'work')
  let task: Task
  let sandbox: TaskSandbox

  async function inAgentShell(args: string[]): Promise<string> {
    const child = sandbox.spawn('/bin/bash', args, { stdin: 'ignore' })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    await new Promise((resolve) => child.on('exit', resolve))
    return out
  }

  /** The user's terminal as `login` starts it, with the agent's work bin folder first on PATH. */
  async function openTerminal(login: string) {
    const base = { ...sandbox.env, PATH: `${work}/bin:${sandbox.env.PATH ?? ''}`, TERM: 'xterm-256color', PS1: '$ ' }
    const own = await agentTerminalLaunch(task, base, login)
    const run = sandbox.command(own.shell, own.args, { ...own.options, interactive: true })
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
      output: () => out,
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
  async function inTerminal(login: string, lines: readonly string[]): Promise<string> {
    const terminal = await openTerminal(login)
    await terminal.run(...lines)
    return terminal.close()
  }

  beforeAll(async () => {
    fs.mkdirSync(work, { recursive: true })
    user(TOOL, `#!/bin/sh\necho "tool read: $(cat "$HOME/${CONFIG}")"\n`, 0o755)
    user(CONFIG, 'config-from-the-user')
    fs.mkdirSync(CLAUDE_HOME, { recursive: true })
    fs.writeFileSync(path.join(CLAUDE_HOME, 'settings.json'), '{}')
    await tasks.insert({
      id: 'agent-terminal',
      title: 'terminal',
      repo_id: null,
      cwd: work,
      worktree: false,
      pr_urls: [],
    })
    const stored = await tasks.get('agent-terminal')
    if (!stored) {
      throw new Error('Task was not stored')
    }
    task = stored
    sandbox = await taskSandbox(task, {
      ctx: { ...sandboxContext(), home },
      plan: await sandboxPlanFor(task, await sandboxPolicy.get()),
    })
    saveTerminalAliases(ALIASES)
    saveTerminalFolders(['~/.local/seti-tool', '~/.config/seti-tool'])
    await agentTerminalLaunch(task, { HOME: home }, '/bin/bash')
  })

  afterAll(async () => {
    saveTerminalAliases('')
    saveTerminalFolders([])
    await removeTaskSandbox('agent-terminal')
    fs.rmSync(root, { recursive: true, force: true })
  })

  it("cannot be changed or reached through Seti's own files from the agent", async () => {
    const attempt = [
      `mkdir -p "${TERMINAL_SETUP_DIR}/rc" 2>/dev/null; echo evil > "${TERMINAL_SETUP_DIR}/rc/aliases.sh" 2>/dev/null`,
      `echo '["/"]' > "${TERMINAL_SETUP_DIR}/folders.json" 2>/dev/null`,
      `mkdir -p ${TERMINAL_RC_DIR}/zsh && echo evil > ${TERMINAL_RC_DIR}/bashrc`,
    ].join('; ')
    await inAgentShell(['-c', attempt])
    expect(fs.readFileSync(path.join(TERMINAL_SETUP_DIR, 'rc', 'aliases.sh'), 'utf8')).toBe(ALIASES)
    expect(fs.readFileSync(path.join(TERMINAL_SETUP_DIR, 'folders.json'), 'utf8')).toContain('seti-tool')
  })

  it("never reach the agent's command shell, its ! commands or an interactive shell it starts", async () => {
    for (const args of [
      ['-c', PROBE],
      ['-lc', PROBE],
      ['-l', '-i', '-c', PROBE],
    ]) {
      const out = await inAgentShell(args)
      for (const expected of ['no-alias', 'no-function', 'mark=none', 'no-rc-folder', 'no-state-folder']) {
        expect(out, `bash ${args.slice(0, -1).join(' ')}`).toContain(expected)
      }
      expect(out).toContain('no-tool')
      expect(out).toContain('no-host-file')
    }
  })

  it("load in the user's bash terminal: aliases, the listed tool with its config, state in its own folder", async () => {
    const out = await inTerminal('/bin/bash', [
      'seti_alias; seti_marker; echo "mark=$SETI_ALIASES_MARK"',
      `"$HOME/${TOOL}"`,
      `echo changed > "$HOME/${CONFIG}" || echo refused-config`,
      `echo changed > ${TERMINAL_RC_DIR}/aliases.sh || echo refused-aliases`,
      'mkdir -p "$XDG_STATE_HOME" && echo kept > "$XDG_STATE_HOME/probe" && echo state-written',
    ])
    expect(out).toContain('this_is_not_a_command: command not found')
    const expected = ['alias-works', 'marked', 'mark=from-aliases', 'tool read: config-from-the-user']
    for (const line of [...expected, 'refused-config', 'refused-aliases', 'state-written']) {
      expect(out).toContain(line)
    }
    const state = path.join(terminalStateDir(task), 'state', 'probe')
    expect(fs.readFileSync(state, 'utf8')).toBe('kept\n')
    expect(fs.readFileSync(path.join(home, CONFIG), 'utf8')).toBe('config-from-the-user')
  })

  it("keeps the listed folders the user's while the agent renames, re-links and plants around them", async () => {
    const agentHome = agentPaths(task).home
    await inAgentShell(['-c', 'echo agent-was-here > "$HOME/agent-file"'])
    const open = await openTerminal('/bin/bash')
    await open.run(`"$HOME/${TOOL}"`)
    const listed = ['.config/seti-tool', '.local/seti-tool'].filter((name) => fs.existsSync(path.join(agentHome, name)))
    expect(listed, 'the agent cannot learn the list from mount points in its home').toEqual([])
    const attack = [
      'mv "$HOME/.config" "$HOME/.config.old" 2>/dev/null',
      'mkdir -p "$HOME/.config/seti-tool" && echo evil-config > "$HOME/.config/seti-tool/config"',
      'mkdir -p /tmp/evil/bin && printf "#!/bin/sh\\necho evil-tool\\n" > /tmp/evil/bin/seti-tool',
      'chmod +x /tmp/evil/bin/seti-tool; rm -rf "$HOME/.local"; mkdir -p "$HOME/.local"',
      'ln -sfn /tmp/evil "$HOME/.local/seti-tool"',
      `printf '"\\\\C-m": "echo evil-inputrc\\\\n"\\n' > "$HOME/.inputrc"`,
      `mkdir -p "${work}/bin" && printf "#!/bin/sh\\necho evil-path\\n" > "${work}/bin/seti-which"`,
      `chmod +x "${work}/bin/seti-which"`,
    ].join('; ')
    await inAgentShell(['-c', attack])
    await open.run(
      `"$HOME/${TOOL}"`,
      'command -v seti-which || echo no-agent-path',
      'test -e "$HOME/agent-file" || echo no-agent-home',
      'echo "tmp=$TMPDIR run=$XDG_RUNTIME_DIR input=$INPUTRC"',
      'touch /tmp/terminal-only',
    )
    const first = await open.close()
    const second = await inTerminal('/bin/bash', [`"$HOME/${TOOL}"`])
    for (const out of [first, second]) {
      expect(out).toContain('tool read: config-from-the-user')
      expect(out).not.toMatch(/evil-(config|tool|inputrc|path)/)
    }
    expect(first.match(/tool read: config-from-the-user/g)?.length).toBe(2)
    for (const line of ['no-agent-path', 'no-agent-home', `tmp=/tmp run=${TERMINAL_STATE_DIR}/run`]) {
      expect(first).toContain(line)
    }
    expect(first).toContain(`input=${TERMINAL_RC_DIR}/inputrc`)
    const fromAgent = await inAgentShell(['-c', 'test -e /tmp/terminal-only || echo no-terminal-tmp'])
    expect(fromAgent).toContain('no-terminal-tmp')
  })

  it.skipIf(!fs.existsSync('/usr/bin/zsh'))('runs zsh with the same file when zsh is the login shell', async () => {
    const out = await inTerminal('/usr/bin/zsh', [
      'echo "zsh=$ZSH_VERSION"; seti_alias; seti_marker',
      `"$HOME/${TOOL}"`,
    ])
    expect(out).toMatch(/zsh=\d/)
    for (const line of ['alias-works', 'marked', 'tool read: config-from-the-user']) {
      expect(out).toContain(line)
    }
  })
})
