import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { claudeToolCall, type AuditPage, type DreamNowResult, type DreamRun, type Revision } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { audit } from '../audit.js'
import { findBinary } from '../binaries.js'
import { messages, tasks } from '../db.js'
import type { DreamHost, DreamSession, DreamSpec, DreamSupport, SessionReport } from '../runtimes/adapter.js'
import { claudeMemory } from '../runtimes/claude/dream.js'
import { adapterFor } from '../runtimes/registry.js'
import { DREAM_TOOLS } from '../seti-tools/dreams.js'
import { callSetiTool } from '../seti-tools/server.js'
import { taskArchives } from '../store/archive.js'
import { auditEvents } from '../store/audit.js'
import { dreamRuns, type DreamEnd } from '../store/dreams.js'
import { sandboxPolicy } from '../store/sandbox.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { keepBefore, keptBefore } from './kept.js'
import { dreamLog } from './log.js'
import { snapshotMemory } from './memory-snapshot.js'
import { dreamAgent } from './now.js'
import { dreamPreface } from './preface.js'
import { cutDreamsAtStart } from './start.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-dream-run-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const bwrap = (() => {
  try {
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

const app = createApp()
const TOKEN = `ghp_${'Q7w6'.repeat(9)}`
const claude = adapterFor('claude')
const real = claude.capabilities.dream

afterAll(() => {
  claude.capabilities.dream = real
  fs.rmSync(scratch, { recursive: true, force: true })
})

const { send } = userApi(app)

/** A runtime whose dream writes one memory line, tries a forbidden write, and reports. */
function fakeDream(): { dream: DreamSupport; seen: { spec?: DreamSpec; refused?: string | null } } {
  const seen: { spec?: DreamSpec; refused?: string | null } = {}
  const dream: DreamSupport = {
    memory: claudeMemory,
    reportedCost: () => null,
    open: async (spec: DreamSpec, _launcher, host: DreamHost) => {
      seen.spec = spec
      const inside = /Memory folder: (\S+)\./.exec(spec.prompt)?.[1] ?? ''
      const file = path.join(claudeMemory(spec.cwd), 'MEMORY.md')
      const outside = claudeToolCall('w0', 'Write', { file_path: path.join(spec.cwd, 'x.md'), content: 'x' })
      seen.refused = await host.gate(outside)
      const line = '- deploy through the proxy [user 2026-11-23]\n'
      const write = claudeToolCall('w1', 'Write', { file_path: path.join(inside, 'MEMORY.md'), content: line })
      if ((await host.gate(write)) === null) {
        fs.writeFileSync(file, line)
      }
      await host.tools[0]?.call({ summary: 'Merged the deploy notes', tidied: ['MEMORY.md: one deploy rule'] })
      const finish: SessionReport = {
        type: 'message',
        raw: {},
        work: false,
        byAgent: true,
        delivered: [],
        events: [
          {
            v: 1,
            thread: '',
            type: 'turn.ended',
            turnId: 't',
            status: 'ok',
            result: 'done',
            cause: 'input',
            costUsd: 0.21,
            answered: [],
          },
        ],
      }
      const session: DreamSession = {
        events: (async function* () {
          yield await Promise.resolve(finish)
        })(),
        interrupt: async () => Promise.resolve(),
        close: () => undefined,
      }
      return Promise.resolve(session)
    },
  }
  return { dream, seen }
}

async function agent(patch: { sandbox?: boolean; seti_control?: 'full' } = {}) {
  const id = randomUUID()
  const cwd = path.join(scratch, 'work', id)
  fs.mkdirSync(cwd, { recursive: true })
  await tasks.insert({ id, title: 'Lead', repo_id: null, cwd, worktree: false, pr_urls: [], sandbox: true, ...patch })
  const memory = claudeMemory(cwd)
  fs.mkdirSync(memory, { recursive: true })
  fs.writeFileSync(path.join(memory, 'MEMORY.md'), `- deploy with ${TOKEN}\n- old note\n`)
  await messages.insert(id, { kind: 'prompt', payload: { text: `Never push to main. The key is ${TOKEN}` } }, [])
  return { id, cwd, memory }
}

/** The agent's dream events as the audit chain holds them, oldest first. */
async function dreamEvents(taskId: string): Promise<AuditPage['events']> {
  const page = await send<AuditPage>('GET', '/audit?area=dream&limit=200')
  return page.data.events.filter((event) => event.subject_id === taskId).reverse()
}

const dreamKinds = async (taskId: string) => (await dreamEvents(taskId)).map((event) => event.kind)

const DONE: DreamEnd = {
  state: 'done',
  reason: null,
  cost_usd: 0,
  steps: 0,
  denials: 0,
  memory_changes: 0,
  memory_filtered: 0,
  report: null,
}

describe('the end of a dream', () => {
  it('ends a dream that a restart cut once, after recording what it changed in memory', async () => {
    const { id, memory } = await agent()
    const run = await dreamRuns.start({ task_id: id, night: '2026-11-23', kind: 'manual', model: 'claude-sonnet-5-5' })
    const before = await snapshotMemory(memory)
    if (!before.ok) {
      throw new Error(before.reason)
    }
    await keepBefore(id, run.id, before.files)
    fs.writeFileSync(path.join(memory, 'MEMORY.md'), '- deploy through the proxy\n')
    await cutDreamsAtStart()
    await cutDreamsAtStart()
    expect(await dreamRuns.get(run.id)).toMatchObject({ state: 'cut', memory_changes: 1 })
    const events = await dreamEvents(id)
    expect(events.map((event) => event.kind)).toEqual(['dream.memory_changed', 'dream.ended'])
    expect(events[1]?.detail).toMatchObject({ run: run.id, state: 'cut', memory_changes: 1 })
    expect(await keptBefore(id, run.id)).toBeNull()
    expect((await dreamPreface(id))?.text).toMatch(/changed 1 of your memory files/)
  })

  it('leaves a dream that ended already as it ended, with no second end in the audit', async () => {
    const { id } = await agent()
    const run = await dreamRuns.start({ task_id: id, night: '2026-11-23', kind: 'manual', model: 'claude-sonnet-5-5' })
    expect(await dreamRuns.end(run.id, DONE)).toMatchObject({ state: 'done' })
    expect(await dreamRuns.end(run.id, { ...DONE, state: 'failed' })).toBeUndefined()
    await cutDreamsAtStart()
    expect(await dreamRuns.get(run.id)).toMatchObject({ state: 'done' })
    expect(await dreamKinds(id)).toEqual([])
  })

  it('still ends the dream when its audit event cannot be written', async () => {
    const { id } = await agent()
    const run = await dreamRuns.start({ task_id: id, night: '2026-11-23', kind: 'manual', model: 'claude-sonnet-5-5' })
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const row = await audit.recordWith(
      async (tx) => dreamRuns.end(run.id, DONE, tx),
      () => {
        throw new Error('no audit')
      },
    )
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('no audit'))
    stderr.mockRestore()
    expect(row).toMatchObject({ state: 'done' })
    expect(await dreamRuns.get(run.id)).toMatchObject({ state: 'done' })
  })
})

async function dreamOf(id: string): Promise<DreamRun> {
  const task = await tasks.get(id)
  const run = task === undefined ? undefined : await dreamAgent(task)
  if (run === undefined) {
    throw new Error('no dream')
  }
  return run
}

describe.skipIf(!bwrap)('Dream now', () => {
  it('shows no dream as ended before its end is in the audit, after its memory changes', async () => {
    await sandboxPolicy.save({ enabled: true, allowed_domains: [], hidden_paths: [] })
    claude.capabilities.dream = fakeDream().dream
    const { id } = await agent()
    const seen: { state: string | null; kinds: string[] } = { state: null, kinds: [] }
    const end = dreamRuns.end.bind(dreamRuns)
    const spy = vi.spyOn(dreamRuns, 'end').mockImplementation(async (...args) => {
      const row = await end(...args)
      seen.state = (await dreamRuns.get(args[0]))?.state ?? null
      seen.kinds = await dreamKinds(id)
      return row
    })
    await dreamOf(id)
    spy.mockRestore()
    expect(seen).toEqual({ state: 'running', kinds: ['dream.started', 'dream.memory_changed'] })
    expect(await dreamKinds(id)).toEqual(['dream.started', 'dream.memory_changed', 'dream.ended'])
  })

  it('runs a dream that changes memory, records it, and reports, keeping secrets out', async () => {
    await sandboxPolicy.save({ enabled: true, allowed_domains: [], hidden_paths: [] })
    const { dream, seen } = fakeDream()
    claude.capabilities.dream = dream
    const { id, memory } = await agent()
    const run = await dreamOf(id)
    expect(run).toMatchObject({ state: 'done', memory_changes: 1, cost_usd: 0.21, denials: 1, kind: 'manual' })
    expect(run.report?.summary).toBe('Merged the deploy notes')
    expect(seen.refused).toMatch(/only its memory folder/)
    expect(seen.spec).toMatchObject({ model: 'sonnet', maxTurns: 60, budgetUsd: 1 })
    const digestPath = /Digest: (\S+)\./.exec(seen.spec?.prompt ?? '')?.[1] ?? ''
    const digest = fs.readFileSync(digestPath, 'utf8')
    expect(digest).toContain('Never push to main')
    expect(digest).not.toContain(TOKEN)
    expect(fs.readFileSync(path.join(path.dirname(digestPath), 'report.md'), 'utf8')).toContain(
      'Merged the deploy notes',
    )
    const [revision] = (await send<Revision[]>('GET', `/revisions?object_type=memory_file&task_id=${id}`)).data
    expect(revision).toMatchObject({ actor: 'system', reason: `dream ${run.night}` })
    expect(JSON.stringify(revision)).not.toContain(TOKEN)
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).toContain('through the proxy')
    expect(await dreamKinds(id)).toEqual(['dream.started', 'dream.memory_changed', 'dream.ended'])
    expect((await dreamEvents(id)).at(-1)?.detail).toMatchObject({ denials: 1, denied_by: ['write_outside 1'] })
    expect((await dreamPreface(id))?.text).toMatch(/changed 1 of your memory files/)
    const logged = (await dreamLog(2)).nights.flatMap((night) => night.runs).find((row) => row.id === run.id)
    expect(logged?.memory_before).toMatchObject({ files: 1, index_lines: 2 })
    expect(logged?.memory_after?.files).toBe(1)
    expect(logged?.undo).toEqual([expect.objectContaining({ kind: 'memory', label: 'MEMORY.md', state: 'open' })])
  })

  it('writes one journal line when a dream starts and one when it ends, with no content', async () => {
    await sandboxPolicy.save({ enabled: true, allowed_domains: [], hidden_paths: [] })
    claude.capabilities.dream = fakeDream().dream
    const { id } = await agent()
    const written = vi.spyOn(process.stdout, 'write')
    const run = await dreamOf(id)
    const lines = written.mock.calls.map(([chunk]) => String(chunk)).filter((line) => line.startsWith('dreams: '))
    written.mockRestore()
    const agentId = id.slice(0, 8)
    expect(lines).toEqual([
      `dreams: agent ${agentId} started dream ${String(run.id)}\n`,
      expect.stringMatching(
        new RegExp(`^dreams: agent ${agentId} ended dream ${String(run.id)} after \\d+ s: done\\n$`),
      ),
    ])
  })

  it('skips an archived or unsandboxed agent, one Claude Code tidied within the hour, and one with no dreams', async () => {
    claude.capabilities.dream = fakeDream().dream
    const skipped = async (id: string) => {
      const run = await dreamOf(id)
      expect(run.state).toBe('skipped')
      return run.reason
    }
    expect(await skipped((await agent({ sandbox: false })).id)).toMatch(/without the sandbox/)
    const locked = await agent()
    fs.writeFileSync(path.join(locked.memory, '.consolidate-lock'), '4242')
    expect(await skipped(locked.id)).toMatch(/within the hour/)
    const archived = await agent()
    await taskArchives.archive(archived.id, 'user')
    expect(await skipped(archived.id)).toMatch(/archived/)
    claude.capabilities.dream = null
    expect(await skipped((await agent()).id)).toMatch(/keeps no memory/)
  })

  it('dreams every agent in turn, one pass at a time; agents are refused and the EA starts it once a day', async () => {
    claude.capabilities.dream = fakeDream().dream
    const { id } = await agent()
    const started = await send<DreamNowResult>('POST', '/dreams/now', {})
    expect(started.status).toBe(200)
    expect(started.data.queued).toBeGreaterThanOrEqual(1)
    const twice = await send<string>('POST', '/dreams/now', {})
    expect([twice.status, twice.data]).toEqual([409, expect.stringMatching(/going through the agents already/)])
    await vi.waitFor(async () => {
      expect((await send<DreamRun[]>('GET', `/tasks/${id}/dreams`)).data[0]?.state).toBe('done')
    })
    await vi.waitFor(async () => {
      expect((await send<string>('POST', '/dreams/now', {}, EA_AUTH)).data).toMatch(/ran today already/)
    })
    expect((await auditEvents.latest('dream.now'))?.actor).toBe('user')
    const lead = await agent({ seti_control: 'full' })
    const tool = DREAM_TOOLS[0]
    if (tool === undefined) {
      throw new Error('No dreams tool')
    }
    const read = await callSetiTool(tool, lead.id, { task: id })
    expect(read.content[0]?.text).toContain('"config_changes"')
  })
})
