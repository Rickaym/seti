import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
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
import { CLAUDE_HOME } from './config.js'
import { tasks } from './db.js'
import { sandboxPlanFor } from './launch-plan.js'
import './runner.js'
import type * as SessionOptions from './session-options.js'
import { sandboxContext } from './session-options.js'
import { sandboxPolicy } from './store/sandbox.js'
import { removeTaskSandbox, taskSandbox, type TaskSandbox } from './task-sandbox.js'
import { bwrapWorks, CONFIG, terminalHarness, TOOL, TOOL_FOLDERS, userTool } from './test-agent-terminal.js'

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

const ALIASES = [
  "alias seti_alias='echo alias-works'",
  'seti_marker() { echo marked; }',
  'export SETI_ALIASES_MARK=from-aliases',
  'this_is_not_a_command',
  '',
].join('\n')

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

describe.skipIf(!bwrapWorks)("a sandboxed agent's terminal with the user's setup", () => {
  const work = path.join(root, 'work')
  let task: Task
  let sandbox: TaskSandbox

  const { inAgentShell, openTerminal, inTerminal, swapWhileOpen } = terminalHarness(
    () => sandbox,
    () => task,
    work,
  )

  beforeAll(async () => {
    fs.mkdirSync(work, { recursive: true })
    userTool(home)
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
    saveTerminalFolders(TOOL_FOLDERS)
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
      `echo changed > "$HOME/${CONFIG}" || echo refused-config-$((1+1))`,
      `echo changed > ${TERMINAL_RC_DIR}/aliases.sh || echo refused-aliases-$((1+1))`,
      'mkdir -p "$XDG_STATE_HOME" && echo kept > "$XDG_STATE_HOME/probe" && echo state-written-$((1+1))',
    ])
    expect(out).toContain('this_is_not_a_command: command not found')
    const expected = ['alias-works', 'marked', 'mark=from-aliases', 'tool read: config-from-the-user']
    for (const line of [...expected, 'refused-config-2', 'refused-aliases-2', 'state-written-2']) {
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
      'command -v seti-which || echo no-agent-path-$((1+1))',
      'test -e "$HOME/agent-file" || echo no-agent-home-$((1+1))',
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
    for (const line of ['no-agent-path-2', 'no-agent-home-2', `tmp=/tmp run=${TERMINAL_STATE_DIR}/run`]) {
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
  it("keeps the user's tool and config while the agent moves its home away and plants its own", async () => {
    for (const out of await swapWhileOpen()) {
      expect(out).toContain('tool read: config-from-the-user')
      expect(out).not.toMatch(/evil-(config|tool)/)
    }
  })
})
