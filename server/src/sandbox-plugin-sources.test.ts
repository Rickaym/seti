import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mountArgs } from './sandbox-bwrap.js'
import { hostView, sandboxMounts, type SandboxLayout } from './sandbox-mounts.js'

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-plugin-mounts-')))
const make = (...parts: string[]) => {
  const dir = path.join(...parts)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const home = make(base, 'home')
const setiHome = make(home, '.seti')
const claudeHome = make(home, '.claude')
fs.writeFileSync(path.join(claudeHome, 'settings.json'), '{}')
const agentsRoot = make(setiHome, 'agents')
const local = make(home, 'plugins-src', 'team')
const linked = path.join(base, 'linked')
const sources = [{ src: local, dest: linked }]

function layoutOf(patch: Partial<SandboxLayout>): SandboxLayout {
  const taskDir = make(setiHome, 'sandbox', 'task')
  return {
    home,
    setiHome,
    claudeHome,
    hidden: [path.join(home, '.ssh')],
    worktreeRoot: make(setiHome, 'worktrees'),
    taskDir,
    cwd: make(taskDir, 'work'),
    dirs: [],
    homeAccess: false,
    agents: { root: agentsRoot, own: [] },
    readOnly: [],
    pluginSources: sources,
    caDir: make(setiHome, 'sandbox-ca', 'public'),
    systemBundle: null,
    browserDb: null,
    pathEnv: '/usr/bin:/bin',
    sessionId: null,
    ...patch,
  }
}

const rooted = () => {
  const root = make(agentsRoot, 'a1')
  const rw = make(root, 'rw')
  make(rw, 'home')
  make(rw, 'tmp')
  const files = make(root, 'files')
  return layoutOf({
    agents: { root: agentsRoot, own: [rw, files] },
    taskDir: root,
    rw,
    ownRoot: rw,
    cwd: make(rw, 'work'),
    workspace: files,
  })
}

const atDest = (layout: SandboxLayout, dest: string) =>
  sandboxMounts(layout, hostView(layout)).filter((mount) => mount.dest === dest)

describe('the plugin marketplace mounts', () => {
  const mount = { kind: 'ro-bind', src: local, dest: linked, optional: true }

  it("binds each checked marketplace read-only at its recorded path, outside a rooted agent's folder", () => {
    expect(atDest(rooted(), linked)).toEqual([mount])
    expect(atDest(layoutOf({}), linked)).toEqual([mount])
  })

  it('binds them with --ro-bind-try, so a folder gone since the check only leaves its plugins out', () => {
    expect(mountArgs({ kind: 'ro-bind', src: local, dest: linked, optional: true })).toEqual([
      '--ro-bind-try',
      local,
      linked,
    ])
    expect(mountArgs({ kind: 'ro-bind', src: local, dest: linked })).toEqual(['--ro-bind', local, linked])
  })

  it('adds none where a bind shows the folder already, or for Codex, Gemini or a bare session', () => {
    const shown = layoutOf({ homeAccess: true, pluginSources: [{ src: local, dest: local }] })
    expect(atDest(shown, local)).toEqual([])
    for (const patch of [{ codex: true }, { gemini: true }, { maintenance: { writable: [], bare: true as const } }]) {
      expect(hostView(layoutOf(patch)).plugins).toEqual([])
    }
    const none = layoutOf({})
    delete none.pluginSources
    expect(hostView(none).plugins).toEqual([])
  })
})
