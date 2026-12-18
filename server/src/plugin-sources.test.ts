import fs from 'node:fs'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentWritable, type FolderWorld } from './agent-terminal-folders.js'
import { AGENTS_ROOT, CLAUDE_HOME, SETI_HOME } from './config.js'
import { tasks } from './db.js'
import { agentsView, marketplaceChecks, pluginSources } from './plugin-sources.js'
import type * as SessionOptions from './session-options.js'

/** A home of the test's own, so no check reads the developer's. */
const home = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const nodeOs = await import('node:os')
  return nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'seti-plugin-sources-home-')))
})

vi.mock('./session-options.js', async (importOriginal) => {
  const actual = await importOriginal<typeof SessionOptions>()
  return { ...actual, sandboxContext: () => ({ ...actual.sandboxContext(), home }) }
})

const make = (...parts: string[]) => {
  const dir = path.join(...parts)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const outside = make(home, 'elsewhere-root')
const local = make(home, 'plugins-src', 'team')
const ssh = make(home, '.ssh')

const directory = (dir: string) => ({ source: { source: 'directory', path: dir }, installLocation: dir })

function record(marketplaces: Record<string, unknown>, off: readonly string[] = []): void {
  const enabled = Object.fromEntries(Object.keys(marketplaces).map((name) => [`p@${name}`, !off.includes(name)]))
  const known = Object.fromEntries(
    Object.entries(marketplaces).map(([name, dir]) => [name, typeof dir === 'string' ? directory(dir) : dir]),
  )
  make(CLAUDE_HOME, 'plugins')
  fs.writeFileSync(path.join(CLAUDE_HOME, 'settings.json'), JSON.stringify({ enabledPlugins: enabled }))
  fs.writeFileSync(path.join(CLAUDE_HOME, 'plugins', 'known_marketplaces.json'), JSON.stringify(known))
}

type Agent = Pick<Task, 'cwd' | 'repos' | 'dirs' | 'home_access'>

async function world(agents: readonly Agent[] = []): Promise<FolderWorld> {
  const ctx = { home, setiHome: SETI_HOME, claudeHome: CLAUDE_HOME, sockets: [], credentials: [] }
  return { ctx, policy: SANDBOX_POLICY_DEFAULT, writable: await agentWritable(home, agents), unsandboxed: 0 }
}

const problems = async (agents: readonly Agent[] = []) =>
  Object.fromEntries(marketplaceChecks(await world(agents)).map((check) => [check.name, check.problem]))

const agent = (patch: Partial<Agent>): Agent => ({
  cwd: make(outside, 'elsewhere'),
  repos: [],
  dirs: [],
  home_access: false,
  ...patch,
})

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

describe('marketplaceChecks', () => {
  it('passes an enabled local marketplace no agent can write, at its recorded and resolved path', async () => {
    const linked = path.join(outside, 'linked')
    fs.symlinkSync(local, linked)
    record({ team: local, link: linked })
    expect(marketplaceChecks(await world())).toEqual([
      { name: 'team', dest: local, src: local, problem: null },
      { name: 'link', dest: linked, src: local, problem: null },
    ])
  })

  it('leaves out marketplaces with no plugin on and those in Claude Code plugins folder', async () => {
    record({ team: local, official: make(CLAUDE_HOME, 'plugins', 'marketplaces', 'official') }, ['team'])
    expect(marketplaceChecks(await world())).toEqual([])
  })

  it("refuses what the terminal folders refuse: home, system, Seti's and Claude's data, keys and logins", async () => {
    const refused = {
      home,
      above: path.dirname(home),
      proc: '/proc',
      ssh: make(ssh, 'keys'),
      mozilla: make(home, '.mozilla', 'profile'),
      pki: make(home, '.pki'),
      codex: make(home, '.codex'),
      seti: SETI_HOME,
      claude: CLAUDE_HOME,
      agents: make(AGENTS_ROOT, 'a1', 'rw'),
      sneaky: path.join(outside, 'sneaky'),
      gone: path.join(outside, 'gone'),
      file: path.join(outside, 'marketplace.json'),
    }
    fs.symlinkSync(ssh, refused.sneaky)
    fs.writeFileSync(refused.file, '{}')
    record(refused)
    const found = await problems()
    expect(new Set(Object.keys(found))).toEqual(new Set(Object.keys(refused)))
    for (const [name, problem] of Object.entries(found)) {
      expect(problem, name).not.toBeNull()
    }
    expect(found.sneaky).toBe('holds keys or credentials the sandbox hides')
    expect(found.gone).toBe('does not exist')
    expect(found.file).toBe('is not a folder')
  })

  it("refuses a folder a home access agent can write, or one in another agent's work or extra folder", async () => {
    const code = make(home, 'code')
    const inWork = make(code, 'market')
    const extra = make(home, '.local', 'extra')
    const inExtra = make(extra, 'market')
    record({ team: local, work: inWork, extra: inExtra })
    expect(await problems()).toEqual({ team: null, work: null, extra: null })
    const writable = 'is a folder an agent can write'
    expect(await problems([agent({ home_access: true })])).toEqual({ team: writable, work: writable, extra: null })
    expect(await problems([agent({ cwd: code }), agent({ dirs: [extra] })])).toEqual({
      team: null,
      work: writable,
      extra: writable,
    })
  })

  it('reads nothing from missing or malformed records', async () => {
    record({ rel: 'plugins-src', odd: 4 })
    expect(marketplaceChecks(await world())).toEqual([])
    fs.writeFileSync(path.join(CLAUDE_HOME, 'plugins', 'known_marketplaces.json'), '{not json')
    expect(marketplaceChecks(await world())).toEqual([])
    fs.rmSync(path.join(CLAUDE_HOME, 'settings.json'))
    expect(marketplaceChecks(await world())).toEqual([])
  })
})

describe('the plugin sources of a launch plan and their reasons in Settings', () => {
  const id = `plugin-sources-${String(Date.now())}`

  beforeEach(() => {
    record({ team: local })
  })

  it('gives the launch plan a marketplace no agent can write, with no reason for Settings', async () => {
    expect(await pluginSources()).toEqual([{ src: local, dest: local }])
    expect((await agentsView()).marketplaces).toEqual(new Map())
  })

  it('keeps one a home access agent can write from the plan and says why in Settings', async () => {
    await tasks.insert({
      id,
      title: id,
      repo_id: null,
      cwd: make(outside, 'cwd'),
      worktree: false,
      pr_urls: [],
      home_access: true,
    })
    expect(await pluginSources()).toEqual([])
    expect((await agentsView()).marketplaces).toEqual(
      new Map([
        ['team', 'Agents do not load it: its marketplace folder ~/plugins-src/team is a folder an agent can write'],
      ]),
    )
  })
})
