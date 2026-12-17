import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  TERMINAL_ALIASES_MAX,
  TERMINAL_FOLDERS_MAX,
  type Task,
  type TerminalAliases,
  type TerminalFolders,
} from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { agentPaths, workFolderOf } from '../agent-paths.js'
import { TERMINAL_RC_SOURCE } from '../agent-terminal-files.js'
import { agentTerminalLaunch, terminalStateDir } from '../agent-terminal-shell.js'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { withinFolder } from '../path-within.js'
import type * as SessionOptions from '../session-options.js'
import { auditEvents } from '../store/audit.js'
import { LOGIN_ARGS } from '../terminal-io.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { fromDevice, pairedDevice } from '../test-device.js'

/** A home of the test's own, so listed folders never touch the developer's. */
const home = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const nodeOs = await import('node:os')
  return nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'seti-agent-terminal-home-')))
})

vi.mock('../session-options.js', async (importOriginal) => {
  const actual = await importOriginal<typeof SessionOptions>()
  return { ...actual, sandboxContext: () => ({ ...actual.sandboxContext(), home }) }
})

const api = userApi(createApp())
const { send, sendOk, sendRaw } = api
const ALIASES = "alias gs='git status'\nseti_marker() { echo marked; }\n"
/** No credential, so the request keeps the agent or mod it runs as. */
const NO_AUTH = {}
const REFUSED = "Only the user sets up agents' terminals, in Seti"

function made(relative: string, file?: string): string {
  const dir = path.join(home, relative)
  fs.mkdirSync(dir, { recursive: true })
  if (file !== undefined) {
    fs.writeFileSync(path.join(dir, file), 'x')
  }
  return `~/${relative}`
}

afterEach(async () => {
  await sendOk('PUT', '/agent-terminal/aliases', { text: '' })
  await sendOk('PUT', '/agent-terminal/folders', { paths: [] })
})

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

/** A zsh under /usr and one outside it, both present to this test whatever the machine has. */
const SYSTEM_ZSH = '/usr/local/seti-test/zsh'
const OTHER_ZSH = '/usr/local/seti-test-link/zsh'

const someTask = { id: 'agent-terminal-task', root: null } as unknown as Task

describe("agents' terminal aliases", () => {
  it('start empty, and with nothing set up the terminal stays a bash login shell with no mount', async () => {
    expect(await sendOk<TerminalAliases>('GET', '/agent-terminal/aliases')).toEqual({ text: '', size: 0, findings: [] })
    expect(await sendOk<TerminalFolders>('GET', '/agent-terminal/folders')).toMatchObject({ folders: [] })
    expect(await agentTerminalLaunch(someTask, { HOME: home }, SYSTEM_ZSH)).toEqual({
      shell: '/bin/bash',
      args: [...LOGIN_ARGS],
      options: { env: { HOME: home }, replace: [], mounts: [] },
    })
  })

  it("load as bash's rc file from a read-only mount, with state in the agent's own folder", async () => {
    const saved = await sendOk<TerminalAliases>('PUT', '/agent-terminal/aliases', { text: ALIASES })
    expect(saved).toEqual({ text: ALIASES, size: Buffer.byteLength(ALIASES), findings: [] })
    const file = path.join(TERMINAL_RC_SOURCE, 'aliases.sh')
    expect(fs.readFileSync(file, 'utf8')).toBe(ALIASES)
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.dirname(TERMINAL_RC_SOURCE)).mode & 0o777).toBe(0o700)
    const bash = await agentTerminalLaunch(someTask, { HOME: home }, '/bin/bash')
    expect(bash).toMatchObject({
      shell: '/bin/bash',
      args: ['--rcfile', '/run/seti-terminal/bashrc', '-i'],
      options: {
        env: {
          HISTFILE: '/run/seti-terminal-state/history',
          XDG_CACHE_HOME: '/run/seti-terminal-state/cache',
          TMPDIR: '/tmp',
          INPUTRC: '/run/seti-terminal/inputrc',
        },
        replace: [
          { kind: 'bind', src: path.join(terminalStateDir(someTask), 'tmp'), dest: '/tmp' },
          { kind: 'tmpfs', dest: home },
        ],
      },
    })
    expect(fs.readFileSync(path.join(TERMINAL_RC_SOURCE, 'bashrc'), 'utf8')).toContain(
      'export XDG_RUNTIME_DIR=/run/seti-terminal-state/run',
    )
    expect(bash.options.mounts.slice(0, 2)).toMatchObject([
      { kind: 'ro-bind', src: TERMINAL_RC_SOURCE, dest: '/run/seti-terminal' },
      { kind: 'bind', dest: '/run/seti-terminal-state' },
    ])
    expect(fs.readFileSync(path.join(TERMINAL_RC_SOURCE, 'zsh', '.zshrc'), 'utf8')).toContain('aliases.sh')
  })

  it("run the user's zsh only when it is a program under /usr, else bash", async () => {
    await sendOk('PUT', '/agent-terminal/aliases', { text: ALIASES })
    const real = fs.realpathSync
    const found: Record<string, string> = { [SYSTEM_ZSH]: SYSTEM_ZSH, [OTHER_ZSH]: '/opt/shells/zsh' }
    const resolve = (file: fs.PathLike, options?: fs.EncodingOption) =>
      typeof file === 'string' && file in found ? found[file] : real(file, options)
    vi.spyOn(fs, 'realpathSync').mockImplementation(resolve as typeof fs.realpathSync)
    try {
      const zsh = await agentTerminalLaunch(someTask, { HOME: home }, SYSTEM_ZSH)
      expect(zsh).toMatchObject({
        shell: SYSTEM_ZSH,
        args: ['-l', '-i'],
        options: { env: { ZDOTDIR: '/run/seti-terminal/zsh' } },
      })
      for (const login of [OTHER_ZSH, '/usr/local/seti-missing/zsh', '/bin/bash']) {
        const launch = await agentTerminalLaunch(someTask, { HOME: home }, login)
        expect(launch, login).toMatchObject({
          shell: '/bin/bash',
          args: ['--rcfile', '/run/seti-terminal/bashrc', '-i'],
        })
        expect(launch.options.env.ZDOTDIR, login).toBeUndefined()
      }
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('audit that they changed and their size, never their text', async () => {
    await sendOk('PUT', '/agent-terminal/aliases', { text: ALIASES })
    const changed = await auditEvents.latest('system.terminal_aliases_changed')
    expect(changed).toMatchObject({ actor: 'user', detail: { size: Buffer.byteLength(ALIASES), previous_size: 0 } })
    expect(JSON.stringify(changed)).not.toContain('git status')
    await sendOk('PUT', '/agent-terminal/aliases', { text: '  \n' })
    expect(await auditEvents.latest('system.terminal_aliases_changed')).toMatchObject({
      summary: "Cleared the aliases of agents' terminals",
      detail: { size: 0, previous_size: Buffer.byteLength(ALIASES) },
    })
  })

  it('warn about a line that looks like a credential, by line and kind, and still save it', async () => {
    const text = `alias ll='ls -l'\nexport GITHUB_TOKEN=ghp_${'a1B2c3D4'.repeat(5)}\n`
    const saved = await sendOk<TerminalAliases>('PUT', '/agent-terminal/aliases', { text })
    expect(saved.text).toBe(text)
    expect([...new Set(saved.findings.map((finding) => finding.line))]).toEqual([2])
    expect(JSON.stringify(await auditEvents.latest('system.terminal_aliases_changed'))).not.toContain('ghp_')
  })

  it(`refuse more than ${String(TERMINAL_ALIASES_MAX)} bytes, and keep the file as it was`, async () => {
    await sendOk('PUT', '/agent-terminal/aliases', { text: ALIASES })
    const res = await sendRaw('PUT', '/agent-terminal/aliases', { text: '#'.repeat(TERMINAL_ALIASES_MAX + 1) })
    expect(res.status).toBe(400)
    expect((await sendOk<TerminalAliases>('GET', '/agent-terminal/aliases')).text).toBe(ALIASES)
  })
})

describe("agents' terminal folders", () => {
  it('show a folder of the home at its place in the sandbox home, and one outside at its own path', async () => {
    const nvim = made('.config/nvim', 'init.lua')
    const saved = await sendOk<TerminalFolders>('PUT', '/agent-terminal/folders', {
      paths: [nvim, '/usr/share/zoneinfo'],
    })
    expect(saved.folders).toEqual([
      { path: nvim, shown_at: nvim, problem: null, secret_names: [] },
      { path: '/usr/share/zoneinfo', shown_at: '/usr/share/zoneinfo', problem: null, secret_names: [] },
    ])
    const base = {
      HOME: '/agents/a/rw/home',
      CODEX_HOME: '/agents/a/rw/home/.codex',
      PATH: '/agents/a/rw/home/bin:/usr/bin',
    }
    const launch = await agentTerminalLaunch(someTask, base, '/bin/bash')
    expect(launch.options.mounts.slice(2)).toEqual([
      { kind: 'ro-bind', src: path.join(home, '.config/nvim'), dest: path.join(home, '.config/nvim') },
      { kind: 'ro-bind', src: '/usr/share/zoneinfo', dest: '/usr/share/zoneinfo' },
    ])
    expect(launch.options.replace[1]).toEqual({ kind: 'tmpfs', dest: home })
    expect(launch.options.rehome).toEqual({ from: '/agents/a/rw/home', to: home })
    expect(launch.options.env).toMatchObject({
      HOME: home,
      CODEX_HOME: path.join(home, '.codex'),
      PATH: `${path.join(home, 'bin')}:/usr/bin`,
    })
    expect(await auditEvents.latest('system.terminal_folders_changed')).toMatchObject({
      actor: 'user',
      detail: { paths: [nvim, '/usr/share/zoneinfo'], previous: [] },
    })
  })

  it('mount a linked folder from where it resolves, at the place it was listed', async () => {
    made('dotfiles-store/zsh-plugins', 'plugin.zsh')
    fs.symlinkSync(path.join(home, 'dotfiles-store/zsh-plugins'), path.join(home, '.zsh-plugins'))
    await sendOk('PUT', '/agent-terminal/folders', { paths: ['~/.zsh-plugins'] })
    const launch = await agentTerminalLaunch(someTask, { HOME: home }, '/bin/bash')
    expect(launch.options.mounts.at(-1)).toEqual({
      kind: 'ro-bind',
      src: path.join(home, 'dotfiles-store/zsh-plugins'),
      dest: path.join(home, '.zsh-plugins'),
    })
  })

  it('warn about names that look like keys or token configs inside a folder, skipping git folders', async () => {
    const tool = made('.config/tool', 'deploy.pem')
    made('.config/tool/.git', 'config')
    made('.config/tool/rclone', 'rclone.conf')
    const saved = await sendOk<TerminalFolders>('PUT', '/agent-terminal/folders', { paths: [tool] })
    expect(saved.folders[0]?.secret_names.toSorted()).toEqual(['deploy.pem', 'rclone/rclone.conf'])
    const kube = made('.config/kube-tool', 'kubeconfig')
    const one = await sendOk<TerminalFolders>('PUT', '/agent-terminal/folders', { paths: [kube] })
    expect(one.folders[0]?.secret_names).toEqual(['kubeconfig'])
  })

  it("let a listed ~/.inputrc stand in for Seti's readline file", async () => {
    fs.writeFileSync(path.join(home, '.inputrc'), 'set bell-style none\n')
    await sendOk('PUT', '/agent-terminal/folders', { paths: ['~/.inputrc'] })
    const launch = await agentTerminalLaunch(someTask, { HOME: home }, '/bin/bash')
    expect(launch.options.env.INPUTRC).toBeUndefined()
    expect(launch.options.mounts.at(-1)).toMatchObject({ dest: path.join(home, '.inputrc') })
  })

  it('count the agents that run outside the sandbox, which reach anything the user can', async () => {
    const before = (await sendOk<TerminalFolders>('GET', '/agent-terminal/folders')).unsandboxed_agents
    await tasks.insert({
      id: 'agent-terminal-outside',
      title: 'Outside',
      repo_id: null,
      cwd: path.join(home, 'outside-agent'),
      worktree: false,
      pr_urls: [],
    })
    await tasks.setSandbox('agent-terminal-outside', false)
    const after = await sendOk<TerminalFolders>('GET', '/agent-terminal/folders')
    expect(after.unsandboxed_agents).toBe(before + 1)
  })

  it("keep the terminal's state out of what archives, exports and the agent's sandbox carry", () => {
    for (const agent of [someTask, { ...someTask, root: path.join(home, 'agents', someTask.id) }]) {
      const state = terminalStateDir(agent)
      const paths = agentPaths(agent)
      const carried = [workFolderOf({ ...agent, cwd: home, dirs: [] }), paths.files, paths.home, paths.tmp]
      for (const dir of carried.filter((entry): entry is string => entry !== null)) {
        expect(withinFolder(state, dir), dir).toBe(false)
      }
    }
  })

  it('refuse secrets, Seti, runtime logins, startup files, the home, system folders and agent folders', async () => {
    made('.ssh')
    made('.claude')
    made('.codex')
    made('.config/gh')
    made('work-of-agent')
    fs.writeFileSync(path.join(home, '.env'), 'X=1')
    fs.writeFileSync(path.join(home, '.bashrc'), '')
    await tasks.insert({
      id: 'agent-terminal-writer',
      title: 'Writer',
      repo_id: null,
      cwd: path.join(home, 'work-of-agent'),
      worktree: false,
      pr_urls: [],
    })
    made('.pki/nssdb')
    const cases: [string, RegExp][] = [
      ['~/.pki', /key store/],
      ['~/.ssh', /hides/],
      ['~/.config', /hides/],
      ['~/.claude', /hides/],
      ['~/.codex', /runtime login/],
      ['~/.bashrc', /startup file/],
      ['~/.env', /key, credential or env/],
      ['~/', /home folder/],
      ['/', /home folder/],
      [path.dirname(home), /home folder/],
      ['/etc', /system folder/],
      ['/proc/self', /system folder/],
      ['~/missing', /does not exist/],
      ['~/work-of-agent', /agent can write/],
      [os.tmpdir(), /home folder|system folder/],
    ]
    for (const [given, reason] of cases) {
      const res = await send('PUT', '/agent-terminal/folders', { paths: [given] })
      expect(res.status, given).toBe(400)
      expect(res.error, given).toMatch(reason)
    }
    const traversal = await send('PUT', '/agent-terminal/folders', { paths: ['~/.config/../.ssh'] })
    expect(traversal.status).toBe(400)
    const many = Array.from({ length: TERMINAL_FOLDERS_MAX + 1 }, (_, n) => `/usr/share/x${String(n)}`)
    expect((await send('PUT', '/agent-terminal/folders', { paths: many })).status).toBe(400)
    expect(await sendOk<TerminalFolders>('GET', '/agent-terminal/folders')).toMatchObject({ folders: [] })
  })
})

describe("the setup of agents' terminals", () => {
  it('refuses the EA, agents, mods and paired devices, reading or writing', async () => {
    await sendOk('PUT', '/agent-terminal/aliases', { text: ALIASES })
    const writes: Record<string, unknown> = { aliases: { text: 'alias x=y' }, folders: { paths: ['/usr/share'] } }
    for (const part of ['aliases', 'folders']) {
      for (const method of ['GET', 'PUT']) {
        const url = `/agent-terminal/${part}`
        const body = method === 'PUT' ? writes[part] : undefined
        expect((await sendRaw(method, url, body, EA_AUTH)).status).toBe(403)
        const agent = { id: 'aliases-agent', title: 'Agent', seti_control: 'full' as const }
        const asTool = await asAgent(agent, async () => send(method, url, body, NO_AUTH))
        expect(asTool).toMatchObject({ status: 403, error: REFUSED })
        const asModCall = await asMod({ id: 'sample', grants: [] }, async () => send(method, url, body, NO_AUTH))
        expect(asModCall).toMatchObject({ status: 403 })
      }
    }
    const phone = await pairedDevice(api)
    expect((await fromDevice(api, phone, { method: 'GET', path: '/agent-terminal/aliases' })).status).toBe(403)
    const write = { method: 'PUT', path: '/agent-terminal/folders', body: { paths: ['/usr/share'] } }
    expect((await fromDevice(api, phone, write)).status).toBe(403)
    expect((await sendOk<TerminalAliases>('GET', '/agent-terminal/aliases')).text).toBe(ALIASES)
    expect(await sendOk<TerminalFolders>('GET', '/agent-terminal/folders')).toMatchObject({ folders: [] })
  })
})
