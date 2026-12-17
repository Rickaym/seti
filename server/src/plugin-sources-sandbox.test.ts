import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createAgentRoot, rootWorkFolder } from './agent-root.js'
import { findBinary } from './binaries.js'
import { CLAUDE_HOME } from './config.js'
import { tasks } from './db.js'
import { sandboxPlanFor } from './launch-plan.js'
import './runner.js'
import type * as SessionOptions from './session-options.js'
import { sandboxContext } from './session-options.js'
import { agentRoots } from './store/agent-roots.js'
import { setiPlugins } from './store/plugins.js'
import { sandboxPolicy } from './store/sandbox.js'
import { removeTaskSandbox, taskSandbox } from './task-sandbox.js'

/** Roots and the fake home outside /tmp, where a rooted sandbox links /tmp into its own folder. */
const outside = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const base = nodePath.join((await import('node:os')).homedir(), '.cache')
  nodeFs.mkdirSync(base, { recursive: true })
  const dir = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(base, 'seti-plugin-sources-')))
  process.env.SETI_AGENTS_ROOT = nodePath.join(dir, 'agents')
  return dir
})

vi.mock('./session-options.js', async (importOriginal) => {
  const actual = await importOriginal<typeof SessionOptions>()
  return { ...actual, sandboxContext: () => ({ ...actual.sandboxContext(), home: `${outside}/home` }) }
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

const home = path.join(outside, 'home')
const market = path.join(home, 'plugins-src', 'team')
const manifest = path.join(market, 'plugins', 'helper', '.claude-plugin', 'plugin.json')
const sneaky = path.join(home, 'plugins-link')
const cache = path.join(CLAUDE_HOME, 'plugins', 'cache', 'team', 'helper', '1.0.0')

/** A user-scope plugin from a local marketplace outside Claude's home, as Claude Code installs it. */
function installPlugin(): void {
  fs.mkdirSync(path.dirname(manifest), { recursive: true })
  fs.writeFileSync(manifest, '{"name":"helper","version":"1.0.0"}\n')
  fs.mkdirSync(path.join(home, '.ssh'), { recursive: true })
  fs.writeFileSync(path.join(home, '.ssh', 'id_ed25519'), 'key')
  fs.symlinkSync(path.join(home, '.ssh'), sneaky)
  fs.mkdirSync(path.join(cache, '.claude-plugin'), { recursive: true })
  fs.writeFileSync(path.join(cache, '.claude-plugin', 'plugin.json'), '{"name":"helper"}\n')
  const directory = (dir: string) => ({ source: { source: 'directory', path: dir }, installLocation: dir })
  const settings = { enabledPlugins: { 'helper@team': true, 'keys@sneaky': true } }
  fs.writeFileSync(path.join(CLAUDE_HOME, 'settings.json'), JSON.stringify(settings))
  const known = { team: directory(market), sneaky: directory(sneaky) }
  fs.writeFileSync(path.join(CLAUDE_HOME, 'plugins', 'known_marketplaces.json'), JSON.stringify(known))
  const installed = { version: 2, plugins: { 'helper@team': [{ scope: 'user', installPath: cache }] } }
  fs.writeFileSync(path.join(CLAUDE_HOME, 'plugins', 'installed_plugins.json'), JSON.stringify(installed))
}

async function stored(id: string): Promise<Task> {
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('Task was not stored')
  }
  return task
}

async function rootedAgent(id: string): Promise<Task> {
  const root = createAgentRoot(id)
  await tasks.insert({ id, title: id, repo_id: null, cwd: rootWorkFolder(root), worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  return stored(id)
}

async function olderAgent(id: string): Promise<Task> {
  const cwd = path.join(outside, 'older-work')
  fs.mkdirSync(cwd, { recursive: true })
  await tasks.insert({ id, title: id, repo_id: null, cwd, worktree: false, pr_urls: [] })
  return stored(id)
}

async function inSandbox(
  agent: Task,
  script: string,
  afterPlan: () => void = () => undefined,
): Promise<{ code: number | null; out: string }> {
  const ctx = { ...sandboxContext(), home }
  const plan = await sandboxPlanFor(agent, await sandboxPolicy.get(), 'claude')
  afterPlan()
  const sandbox = await taskSandbox(agent, { ctx, plan })
  const child = sandbox.spawn('/bin/bash', ['-c', script], { stdin: 'ignore' })
  let out = ''
  child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
  child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve))
  return { code, out }
}

const readsPlugin = [
  `echo "manifest=$(cat '${manifest}')"`,
  `test -e "$HOME/.claude/plugins/cache/team/helper/1.0.0/.claude-plugin/plugin.json" && echo cache-in-home`,
  `touch '${path.join(market, 'planted')}' 2>/dev/null && echo WROTE-MARKET`,
  `ls '${sneaky}/' 2>/dev/null | grep -q id_ed25519 && echo LEAKED-KEYS`,
  'true',
].join('\n')

describe.skipIf(!available)("the user's Claude Code plugins in a sandbox", () => {
  let rooted: Task
  let older: Task

  beforeAll(async () => {
    fs.mkdirSync(path.join(CLAUDE_HOME, 'plugins'), { recursive: true })
    installPlugin()
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    rooted = await rootedAgent(`rooted-${String(Date.now())}`)
    older = await olderAgent(`older-${String(Date.now())}`)
  })

  afterAll(async () => {
    await removeTaskSandbox(rooted.id)
    await removeTaskSandbox(older.id)
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('show a rooted agent its local marketplace read-only at the path Claude Code recorded', async () => {
    const { code, out } = await inSandbox(rooted, readsPlugin)
    expect(out).toContain('manifest={"name":"helper","version":"1.0.0"}\n')
    expect(out).toContain('cache-in-home')
    expect(out).not.toContain('WROTE-MARKET')
    expect(out).not.toContain('LEAKED-KEYS')
    expect(code).toBe(0)
  })

  it('cannot be replaced by a rooted agent for its next process or on the host', async () => {
    const plant = [
      `mv '${path.join(home, 'plugins-src')}' '${path.join(home, 'aside')}' && echo moved-in-process`,
      `mkdir -p '${path.dirname(manifest)}' && echo planted > '${manifest}'`,
      'true',
    ].join('\n')
    const planted = await inSandbox(rooted, plant)
    expect(planted.code).toBe(0)
    const { out } = await inSandbox(rooted, `cat '${manifest}'`)
    expect(out).toBe('{"name":"helper","version":"1.0.0"}\n')
    expect(fs.readFileSync(manifest, 'utf8')).toBe('{"name":"helper","version":"1.0.0"}\n')
    const rw = path.dirname(rooted.cwd)
    expect(fs.existsSync(path.join(rw, 'home', 'plugins-src'))).toBe(false)
  })

  it('start without the plugin when its marketplace folder is gone after the check', async () => {
    const aside = `${market}.aside`
    const { code, out } = await inSandbox(rooted, `test -e '${manifest}' && echo FOUND; echo started`, () => {
      fs.renameSync(market, aside)
    })
    fs.renameSync(aside, market)
    expect(out).toBe('started\n')
    expect(code).toBe(0)
  })

  it("drop a Seti default from a rooted agent's next start once another agent can write it", async () => {
    const shared = path.join(home, 'local-plugins')
    const dir = path.join(shared, 'helper')
    fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), '{"name":"local-helper"}\n')
    const plugin = await setiPlugins.create({ name: 'local-helper', path: dir, version: null, description: '' })
    const writer = `writer-${String(Date.now())}`
    try {
      const before = await inSandbox(rooted, `cat '${path.join(dir, '.claude-plugin', 'plugin.json')}'`)
      expect(before.out).toBe('{"name":"local-helper"}\n')
      await tasks.insert({ id: writer, title: writer, repo_id: null, cwd: shared, worktree: false, pr_urls: [] })
      const after = await inSandbox(rooted, `test -e '${dir}' && echo SHOWN; echo started`)
      expect(after.out).toBe('started\n')
      expect(after.code).toBe(0)
    } finally {
      await tasks.remove(writer)
      await setiPlugins.remove(plugin.id)
    }
  })

  it('show an older agent the same marketplace, still read-only', async () => {
    const { code, out } = await inSandbox(older, readsPlugin)
    expect(out).toContain('manifest={"name":"helper","version":"1.0.0"}\n')
    expect(out).toContain('cache-in-home')
    expect(out).not.toContain('WROTE-MARKET')
    expect(out).not.toContain('LEAKED-KEYS')
    expect(code).toBe(0)
  })
})
