import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { hostView, sandboxMounts, type SandboxLayout } from './sandbox-mounts.js'
import { sandboxView } from './sandbox-view.js'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-view-')))
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const make = (dir: string) => {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * A home with `count` worktrees of one repository at its top level, as many admin folders of
 * worktrees that are gone, and as many pinned read-only folders.
 */
function host(count: number): SandboxLayout {
  const home = make(path.join(root, `home-${String(count)}`))
  const setiHome = make(path.join(home, '.seti'))
  const common = make(path.join(home, 'main', '.git'))
  fs.writeFileSync(path.join(common, 'config'), '')
  const readOnly: string[] = []
  for (let i = 0; i < count; i++) {
    const worktree = make(path.join(home, `wt-${String(i)}`))
    const admin = make(path.join(common, 'worktrees', `wt-${String(i)}`))
    fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${admin}\n`)
    fs.writeFileSync(path.join(admin, 'gitdir'), `${path.join(worktree, '.git')}\n`)
    fs.writeFileSync(path.join(admin, 'commondir'), '../..\n')
    const name = `gone-${String(i)}`
    const gone = make(path.join(common, 'worktrees', name))
    fs.writeFileSync(path.join(gone, 'gitdir'), `${path.join(setiHome, 'worktrees', name, '.git')}\n`)
    readOnly.push(make(path.join(root, `tools-${String(count)}`, String(i))))
  }
  return {
    home,
    setiHome,
    worktreeRoot: path.join(setiHome, 'worktrees'),
    claudeHome: make(path.join(home, '.claude')),
    agents: { root: path.join(setiHome, 'agents'), own: [] },
    taskDir: make(path.join(setiHome, 'sandbox', 'task')),
    cwd: path.join(home, 'wt-0'),
    dirs: [],
    homeAccess: true,
    readOnly,
    caDir: path.join(setiHome, 'ca'),
    systemBundle: null,
    browserDb: null,
    hidden: Array.from({ length: 50 }, (_, i) => path.join(home, `.secret-${String(i)}`)),
    pathEnv: '',
    sessionId: null,
  }
}

/** CPU time, in microseconds, that building the mounts once takes after a warm-up run. */
function cpuOf(layout: SandboxLayout): number {
  sandboxMounts(layout, hostView(layout))
  const start = process.cpuUsage()
  sandboxMounts(layout, hostView(layout))
  const used = process.cpuUsage(start)
  return used.user + used.system
}

describe('building a sandbox on a host with many worktrees', () => {
  const small = host(250)
  const large = host(2000)

  it('takes time in proportion to the worktrees and binds, not to their square', () => {
    // Eight times the worktrees took 33 times as long when each was compared with every bind.
    expect(cpuOf(large) / cpuOf(small)).toBeLessThan(16)
  }, 60_000)

  it('reads the host in a worker, so the event loop keeps turning meanwhile', async () => {
    let last = performance.now()
    let longest = 0
    const beat = setInterval(() => {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }, 5)
    const view = await sandboxView(large).finally(() => {
      clearInterval(beat)
    })
    expect(longest).toBeLessThan(1000)
    expect(sandboxMounts(large, view)).toEqual(sandboxMounts(large, hostView(large)))
  }, 60_000)
})
