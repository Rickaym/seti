import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { hostView, sandboxMounts, type Mount, type SandboxLayout } from './sandbox-mounts.js'
import { pluginSources, type PluginSourceRules } from './sandbox-plugin-sources.js'

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-plugin-sources-')))
const make = (...parts: string[]) => {
  const dir = path.join(...parts)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const home = make(base, 'home')
const setiHome = make(home, '.seti')
const claudeHome = make(home, '.claude')
const agentsRoot = make(setiHome, 'agents')
const ssh = make(home, '.ssh')
const outsideHome = make(base, 'srv', 'marketplaces', 'tools')
const local = make(home, 'plugins-src', 'team')
make(local, 'plugins', 'helper', '.claude-plugin')

const rules: PluginSourceRules = { home, setiHome, claudeHome, hidden: [ssh], agents: { root: agentsRoot, own: [] } }

function record(enabled: Record<string, unknown>, marketplaces: Record<string, unknown>): void {
  fs.writeFileSync(path.join(claudeHome, 'settings.json'), JSON.stringify({ enabledPlugins: enabled }))
  make(claudeHome, 'plugins')
  fs.writeFileSync(path.join(claudeHome, 'plugins', 'known_marketplaces.json'), JSON.stringify(marketplaces))
}

const directory = (dir: string) => ({ source: { source: 'directory', path: dir }, installLocation: dir })

describe('pluginSources', () => {
  it('lists the local marketplaces of enabled plugins at the path Claude Code recorded', () => {
    record({ 'helper@team': true, 'tool@tools': true }, { team: directory(local), tools: directory(outsideHome) })
    expect(pluginSources(rules)).toEqual([
      { src: local, dest: local },
      { src: outsideHome, dest: outsideHome },
    ])
  })

  it('leaves out marketplaces with no plugin turned on and those in Claude Code plugins folder', () => {
    const cached = make(claudeHome, 'plugins', 'marketplaces', 'official')
    record(
      { 'helper@team': false, 'tool@official': true },
      { team: directory(local), tools: directory(outsideHome), official: { installLocation: cached } },
    )
    expect(pluginSources(rules)).toEqual([])
  })

  it('refuses the home, a folder above it, hidden paths and the folders of Seti and Claude Code', () => {
    const refusedDirs = [home, base, ssh, make(ssh, 'keys'), setiHome, make(agentsRoot, 'a1', 'rw'), claudeHome]
    const marketplaces = Object.fromEntries(refusedDirs.map((dir, i) => [`m${String(i)}`, directory(dir)]))
    const enabled = Object.fromEntries(refusedDirs.map((_, i) => [`p@m${String(i)}`, true]))
    record(enabled, marketplaces)
    expect(pluginSources(rules)).toEqual([])
  })

  it('refuses a folder that holds a hidden path', () => {
    const holder = make(base, 'holder')
    record({ 'p@m': true }, { m: directory(holder) })
    expect(pluginSources({ ...rules, hidden: [path.join(holder, 'secrets')] })).toEqual([])
  })

  it('follows a link to the folder it names, and refuses one that leads into a hidden path', () => {
    const linked = path.join(base, 'linked-market')
    const sneaky = path.join(base, 'sneaky-market')
    fs.symlinkSync(outsideHome, linked)
    fs.symlinkSync(ssh, sneaky)
    record({ 'a@good': true, 'b@bad': true }, { good: directory(linked), bad: directory(sneaky) })
    expect(pluginSources(rules)).toEqual([{ src: outsideHome, dest: linked }])
  })

  it('ignores missing or malformed records, relative paths and files', () => {
    const file = path.join(base, 'marketplace.json')
    fs.writeFileSync(file, '{}')
    record(
      { 'a@rel': true, 'b@file': true, 'c@gone': true, 'd@odd': true, nonsense: true },
      { rel: directory('plugins-src'), file: directory(file), gone: directory(path.join(base, 'gone')), odd: 4 },
    )
    expect(pluginSources(rules)).toEqual([])
    fs.writeFileSync(path.join(claudeHome, 'plugins', 'known_marketplaces.json'), '{not json')
    expect(pluginSources(rules)).toEqual([])
    fs.rmSync(path.join(claudeHome, 'settings.json'))
    expect(pluginSources(rules)).toEqual([])
  })
})

const roMount = (dir: string): Mount => ({ kind: 'ro-bind', src: dir, dest: dir })

function layoutOf(patch: Partial<SandboxLayout>): SandboxLayout {
  const taskDir = make(setiHome, 'sandbox', 'task')
  return {
    ...rules,
    worktreeRoot: make(setiHome, 'worktrees'),
    taskDir,
    cwd: make(taskDir, 'work'),
    dirs: [],
    homeAccess: false,
    agents: { root: agentsRoot, own: [] },
    readOnly: [],
    caDir: make(setiHome, 'sandbox-ca', 'public'),
    systemBundle: null,
    browserDb: null,
    pathEnv: '/usr/bin:/bin',
    sessionId: null,
    ...patch,
  }
}

describe('the plugin marketplace mounts', () => {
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

  it("shows a rooted agent the marketplace read-only at its host path, outside the agent's folder", () => {
    record({ 'helper@team': true }, { team: directory(local) })
    const layout = rooted()
    const mounts = sandboxMounts(layout, hostView(layout))
    expect(mounts.filter((mount) => mount.dest === local)).toEqual([roMount(local)])
    expect(mounts.some((mount) => 'src' in mount && mount.src === local && mount.dest !== local)).toBe(false)
  })

  it('shows an older agent the marketplace at its path, and leaves it to a home access bind', () => {
    record({ 'helper@team': true }, { team: directory(local) })
    const older = layoutOf({})
    expect(sandboxMounts(older, hostView(older)).filter((mount) => mount.dest === local)).toEqual([roMount(local)])
    const homeAccess = layoutOf({ homeAccess: true })
    const mounts = sandboxMounts(homeAccess, hostView(homeAccess))
    expect(mounts.filter((mount) => mount.dest === local)).toEqual([])
    expect(mounts).toContainEqual({
      kind: 'bind',
      src: path.join(home, 'plugins-src'),
      dest: path.join(home, 'plugins-src'),
    })
  })

  it('mounts none for a Codex or Gemini agent or a bare session', () => {
    record({ 'helper@team': true }, { team: directory(local) })
    for (const patch of [{ codex: true }, { gemini: true }, { maintenance: { writable: [], bare: true as const } }]) {
      const layout = layoutOf(patch)
      expect(hostView(layout).plugins).toEqual([])
    }
  })
})
