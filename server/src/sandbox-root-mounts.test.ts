import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mountProblem, type MountRules } from './sandbox-mount-rules.js'
import { hostView, sandboxMounts, type HostView, type Mount, type SandboxLayout } from './sandbox-mounts.js'
import { sandboxDirs } from './sandbox-own-dirs.js'

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-root-mounts-')))
const make = (...parts: string[]) => {
  const dir = path.join(...parts)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const home = make(base, 'home')
const setiHome = make(home, '.seti')
const claudeHome = make(home, '.claude')
fs.writeFileSync(path.join(claudeHome, 'settings.json'), '{}')
make(home, '.nvm', 'versions')
make(home, '.npm')
make(home, '.cache', 'uv')
fs.writeFileSync(path.join(home, '.gitconfig'), '')
const agentsRoot = make(setiHome, 'agents')
const root = make(agentsRoot, 'a1')
const rw = make(root, 'rw')
const files = make(root, 'files')
const work = make(rw, 'work')
for (const dir of ['home', 'tmp']) {
  make(rw, dir)
}
const other = make(agentsRoot, 'a2', 'rw', 'work')

const rules = (own: readonly string[]): MountRules => ({
  home,
  setiHome,
  worktreeRoot: path.join(setiHome, 'worktrees'),
  claudeHome,
  hidden: [path.join(home, '.ssh')],
  agents: { root: agentsRoot, own },
})

const rooted = (patch: Partial<SandboxLayout> = {}): SandboxLayout => ({
  ...rules([rw, files]),
  taskDir: root,
  cwd: work,
  dirs: [],
  homeAccess: false,
  ownRoot: rw,
  rw,
  workspace: files,
  readOnly: [],
  caDir: make(setiHome, 'sandbox-ca', 'public'),
  systemBundle: null,
  browserDb: null,
  pathEnv: '/usr/bin:/bin',
  sessionId: null,
  ...patch,
})

const find = (mounts: readonly Mount[], dest: string) => mounts.filter((mount) => mount.dest === dest)
const sources = (mounts: readonly Mount[]) => mounts.flatMap((mount) => ('src' in mount ? [mount.src] : []))

describe('mountProblem in the agents root', () => {
  it("lets a rooted agent mount only its own rw and files, never its root's other folders", () => {
    const mine = rules([rw, files])
    expect(mountProblem(rw, mine)).toBeNull()
    expect(mountProblem(work, mine)).toBeNull()
    expect(mountProblem(path.join(files, 'notes'), mine)).toBeNull()
    for (const dir of [root, path.join(root, 'run'), path.join(root, 'secrets'), path.join(root, 'ssh')]) {
      expect(mountProblem(dir, mine)).toMatch(/only the agent's own working and files folders open/)
    }
  })

  it("refuses another agent's root and the agents root itself", () => {
    const mine = rules([rw, files])
    expect(mountProblem(other, mine)).toMatch(/in an agent's root/)
    expect(mountProblem(agentsRoot, mine)).toMatch(/in an agent's root/)
    expect(mountProblem(other, rules([]))).toMatch(/in an agent's root/)
  })

  it('refuses a folder above the agents root for a rooted agent, and covers it for an older one', () => {
    const outside = { ...rules([rw, files]), home: path.join(base, 'elsewhere'), setiHome: path.join(base, 'x') }
    expect(mountProblem(home, outside)).toMatch(/holds every agent's root/)
    const older = { ...outside, agents: { root: agentsRoot, own: [] } }
    expect(mountProblem(home, older)).toBeNull()
  })
})

describe("a rooted agent's mounts", () => {
  const layout = rooted()
  const view = hostView(layout)
  const mounts = sandboxMounts(layout, view)

  it('binds rw once, writable at its own path, and nothing inside it again', () => {
    expect(view.writable).toEqual([rw])
    expect(find(mounts, rw)).toEqual([{ kind: 'bind', src: rw, dest: rw }])
    expect(find(mounts, work)).toEqual([])
    expect(find(mounts, files)).toEqual([{ kind: 'bind', src: files, dest: files }])
  })

  it('mounts no shared cache and shows toolchains read-only at both homes', () => {
    expect(sources(mounts)).not.toContain(path.join(home, '.npm'))
    expect(sources(mounts)).not.toContain(path.join(home, '.cache', 'uv'))
    const nvm = path.join(home, '.nvm')
    expect(find(mounts, nvm)).toEqual([{ kind: 'ro-bind', src: nvm, dest: nvm }])
    expect(find(mounts, path.join(rw, 'home', '.nvm'))).toEqual([
      { kind: 'ro-bind', src: nvm, dest: path.join(rw, 'home', '.nvm') },
    ])
    expect(find(mounts, path.join(rw, 'home', '.gitconfig'))[0]?.kind).toBe('ro-bind')
  })

  it("puts Claude Code's configuration and ssh in its own home, and ssh at the user's home too", () => {
    const inside = path.join(rw, 'home', '.claude', 'settings.json')
    expect(find(mounts, inside)).toEqual([
      { kind: 'ro-bind', src: path.join(claudeHome, 'settings.json'), dest: inside },
    ])
    const ssh = { dir: make(root, 'ssh'), agentDir: make(root, 'ssh-agent'), muxDir: make(root, 'ssh-mux') }
    const withSsh = sandboxMounts({ ...layout, ssh }, view)
    expect(find(withSsh, path.join(home, '.ssh'))).toEqual([
      { kind: 'ro-bind', src: ssh.dir, dest: path.join(home, '.ssh') },
    ])
    expect(find(withSsh, path.join(rw, 'home', '.ssh'))).toEqual([
      { kind: 'ro-bind', src: ssh.dir, dest: path.join(rw, 'home', '.ssh') },
    ])
  })

  it('links /tmp into rw, or binds rw/tmp there when a mounted folder lies under /tmp', () => {
    expect(find(mounts, '/tmp')).toEqual([{ kind: 'bind', src: path.join(rw, 'tmp'), dest: '/tmp' }])
    const at = '/srv/agents/a1/rw'
    const plain: HostView = {
      writable: [at],
      readOnly: [],
      homeTools: [],
      guards: [],
      system: [],
      runtime: [],
      masks: [],
    }
    const linked = sandboxMounts(rooted({ rw: at, cwd: `${at}/work`, workspace: null, home: '/home/u' }), plain)
    expect(find(linked, '/tmp')).toEqual([{ kind: 'symlink', target: `${at}/tmp`, dest: '/tmp' }])
  })

  it('counts its home and /tmp as its own, with the mounts inside them and the kept entries', () => {
    const dirs = sandboxDirs(mounts, layout)
    expect(dirs.own).toEqual([
      { dest: '/tmp', src: path.join(rw, 'tmp') },
      { dest: path.join(rw, 'tmp'), src: path.join(rw, 'tmp') },
      { dest: path.join(rw, 'home'), src: path.join(rw, 'home') },
    ])
    expect(dirs.mounted).toContain(path.join(rw, 'home', '.nvm'))
    expect(dirs.kept).toContain(path.join(rw, 'home', '.claude'))
  })

  it('mounts no shared cache in a maintenance session either, which binds its folders apart', () => {
    const dream: SandboxLayout = { ...rooted(), taskDir: make(root, 'maintenance'), maintenance: { writable: [] } }
    delete dream.rw
    const dreamMounts = sandboxMounts(dream, hostView(dream))
    expect(sources(dreamMounts)).not.toContain(path.join(home, '.npm'))
    expect(find(dreamMounts, work)).toEqual([{ kind: 'ro-bind', src: work, dest: work }])
  })
})

describe("a moved agent's links at its old home", () => {
  it('links no entry at or above a mount point the old sandbox left, and links the others', () => {
    const program = path.join(home, 'install', 'node_modules', '.pnpm', 'sdk@1', 'node_modules', 'sdk', 'claude')
    fs.mkdirSync(path.dirname(program), { recursive: true })
    fs.writeFileSync(program, '')
    const stub = path.join(rw, 'home', path.relative(home, program))
    fs.mkdirSync(path.dirname(stub), { recursive: true })
    fs.writeFileSync(stub, '')
    fs.writeFileSync(path.join(rw, 'home', '.bashrc'), '')
    make(rw, 'home', 'notes')
    const layout = rooted({ movedFrom: { work: null, workspace: null } })
    const mounts = sandboxMounts(layout, hostView(layout), [program])
    const links = mounts.filter((mount) => mount.kind === 'symlink').map((mount) => mount.dest)
    expect(links.filter((dest) => program === dest || program.startsWith(`${dest}${path.sep}`))).toEqual([])
    expect(links).toEqual(expect.arrayContaining([path.join(home, '.bashrc'), path.join(home, 'notes')]))
    expect(find(mounts, program)).toEqual([{ kind: 'ro-bind', src: program, dest: program }])
  })
})

describe("an older agent's mounts", () => {
  it('covers the agents root when a folder it mounts holds it', () => {
    const layout: SandboxLayout = {
      ...rooted(),
      agents: { root: agentsRoot, own: [] },
      cwd: base,
      ownRoot: path.join(base, 'work'),
      workspace: null,
      taskDir: make(setiHome, 'sandbox', 'older'),
    }
    delete layout.rw
    const mounts = sandboxMounts(layout, hostView(layout))
    expect(find(mounts, agentsRoot)).toEqual([{ kind: 'tmpfs', dest: agentsRoot }])
  })
})
