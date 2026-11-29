import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { guardCommand, type GuardScope } from './permission-guard.js'
import type { Mount } from './sandbox-mounts.js'
import { sandboxDirs } from './sandbox-own-dirs.js'

const HOME = '/home/me'
const taskDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-sandbox-'))
const privateHome = path.join(taskDir, 'home')
fs.mkdirSync(path.join(privateHome, 'dash-foo'), { recursive: true })
fs.symlinkSync('/home/me/shared', path.join(privateHome, 'linked'))

afterAll(() => {
  fs.rmSync(taskDir, { recursive: true, force: true })
})

const bind = (dest: string): Mount => ({ kind: 'bind', src: dest, dest })
const mounts: Mount[] = [
  { kind: 'ro-bind', src: '/usr', dest: '/usr' },
  { kind: 'bind', src: path.join(taskDir, 'tmp'), dest: '/tmp' },
  { kind: 'bind', src: privateHome, dest: HOME },
  bind('/home/me/.seti/worktrees/web'),
  bind('/home/me/shared'),
  bind('/home/me/code'),
  bind('/home/me/.cache/uv'),
  { kind: 'ro-bind', src: '/home/me/.local/bin', dest: '/home/me/.local/bin' },
  { kind: 'tmpfs', dest: '/home/me/.seti/credentials' },
]

const unsandboxed: GuardScope = {
  home: HOME,
  roots: ['/home/me/.seti/worktrees/web', '/home/me/.seti/workspaces/t1'],
  protectedDirs: ['/home/me/.ssh', '/home/me/.config'],
  sandboxed: false,
  sandboxDirs: sandboxDirs(mounts, { home: HOME, taskDir }),
}
const sandboxed: GuardScope = { ...unsandboxed, sandboxed: true }

const refused = (command: string, scope: GuardScope = sandboxed) => guardCommand(command, scope) !== null

const CLEANUPS = [
  'rm -rf ~/dash-foo/node_modules',
  'rm -rf ~/pca-x/.venv ~/pca-y/.venv',
  'rm -rf ~/.pnpm-store',
  'cd ~/dash-foo && rm -rf .next node_modules',
  'rm -rf /home/me/dash-foo/.next',
  'rm -rf ~/dash-*/node_modules',
]

describe('the rm guard in a sandbox', () => {
  it('takes the private home and /tmp from the mounts, with what is mounted over them', () => {
    const dirs = sandboxDirs(mounts, { home: HOME, taskDir })
    expect(dirs.own.map((entry) => entry.dest)).toEqual(['/tmp', HOME])
    expect(dirs.mounted).toEqual([
      '/home/me/.seti/worktrees/web',
      '/home/me/shared',
      '/home/me/code',
      '/home/me/.cache/uv',
      '/home/me/.local/bin',
      '/home/me/.seti/credentials',
    ])
    const over = sandboxDirs([...mounts, bind('/home')], { home: HOME, taskDir })
    expect(over.own.map((entry) => entry.dest)).toEqual(['/tmp'])
  })

  it('lets a sandboxed agent clean its own home', () => {
    for (const command of CLEANUPS) {
      expect(refused(command), command).toBe(false)
    }
    expect(refused('rm -rf /tmp/build')).toBe(false)
  })

  it('stops the same cleanups outside the sandbox, or when the sandbox mounts are unknown', () => {
    for (const command of CLEANUPS) {
      expect(refused(command, unsandboxed), command).toBe(true)
      expect(refused(command, { ...sandboxed, sandboxDirs: null }), command).toBe(true)
    }
  })

  it('stops the home itself, /tmp and / as before', () => {
    for (const command of [
      'rm -rf ~',
      'rm -rf ~/',
      'rm -rf ~/*',
      'rm -rf ~/.*',
      'rm -rf /home/me',
      'rm -rf /tmp',
      'rm -rf /',
    ]) {
      expect(refused(command), command).toBe(true)
    }
  })

  it('stops paths a variable or command makes', () => {
    for (const command of [
      'rm -rf $HOME',
      'rm -rf "$HOME/dash-foo"',
      'rm -rf ${HOME}/.pnpm-store',
      'rm -rf $(pwd)/x',
    ]) {
      expect(refused(command), command).toBe(true)
    }
  })

  it('stops the home entries that hold logins, memory or runtime state', () => {
    for (const entry of [
      '.claude',
      '.claude/projects',
      '.claude.json',
      '.codex',
      '.gemini',
      '.ssh',
      '.config',
      '.pki',
    ]) {
      expect(refused(`rm -rf ~/${entry}`), entry).toBe(true)
    }
    expect(refused('rm -rf ~/.c*')).toBe(true)
  })

  it('stops host folders mounted into the home, and folders that hold one', () => {
    for (const target of [
      '~/shared/build',
      '~/code',
      '~/.cache',
      '~/.cache/uv/wheels',
      '~/.local',
      '~/.seti',
      '~/sh*',
    ]) {
      expect(refused(`rm -rf ${target}`), target).toBe(true)
    }
    expect(refused('cd ~/code && rm -rf node_modules')).toBe(true)
  })

  it('stops a path through a symlink in the private home', () => {
    expect(refused('rm -rf ~/linked/build')).toBe(true)
    expect(refused('rm -rf ~/linked')).toBe(true)
    expect(refused('cd ~/linked && rm -rf build')).toBe(true)
  })

  it('keeps the agent directories own as before', () => {
    expect(refused('rm -rf /home/me/.seti/worktrees/web/node_modules')).toBe(false)
    expect(refused('rm -rf /home/me/.seti/worktrees/web/node_modules', unsandboxed)).toBe(false)
  })
})
