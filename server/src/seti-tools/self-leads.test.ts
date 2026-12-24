import { randomUUID } from 'node:crypto'
import { SETI_CONTROL_LEVELS, WORKER_LIMITS, type SetiControlLevel, type Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { withinDelegateLimits } from '../crew/delegate-limits.js'
import { sql, tasks } from '../db.js'
import { callSessionTool, listSessionTools } from '../session-tools.js'
import { permissionRules } from '../store/permissions.js'
import { withBundledMods } from '../test-mods.js'
import { SETI_TOOLS, setiToolNamed } from './catalog.js'
import { EVERY_AGENT, ON_ONE_AGENT, READS_SETI, toolsFor, toolsForAgent } from './levels.js'
import { callSetiTool } from './server.js'
import { ON_OWN_WORKER, ON_SELF_OR_WORKER } from './workers.js'

createApp()
withBundledMods()

const RUNTIMES = ['claude', 'codex', 'gemini'] as const
type Runtime = (typeof RUNTIMES)[number]

async function newTask(
  opts: { level?: SetiControlLevel; runtime?: Runtime; by?: string; archived?: boolean } = {},
): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title: `Lead ${id.slice(0, 8)}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
    ...(opts.level === undefined ? {} : { seti_control: opts.level }),
    ...(opts.runtime === undefined ? {} : { runtime: opts.runtime }),
    ...(opts.by === undefined ? { workers: true } : { delegated_by: opts.by }),
  })
  if (opts.archived === true) {
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${id}`
  }
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

const namesAt = (level: SetiControlLevel) => new Set(toolsFor(level).map((entry) => entry.name))

/** Calls a seti tool as the runtime's session does: through the control plane's gate. */
async function viaGate(caller: Task, tool: string, args: Record<string, unknown>) {
  await permissionRules.add(caller.id, 'allow', `mcp__seti__${tool}`)
  const answer = await callSessionTool(caller.id, { server: 'seti', tool, args }, new AbortController().signal)
  const result = answer.result as { content?: { text?: string }[]; isError?: boolean }
  return { text: (result.content ?? []).map((block) => block.text ?? '').join(''), isError: result.isError === true }
}

const OUTSIDE = 'act only on you and the workers you started'

/** Tools that refuse an idle worker with nothing waiting for their own reasons, not ownership. */
const IDLE_REFUSES = new Set(['stop_task', 'hand_over_updates'])

/** What Self gives an agent no agent started beyond what it gives a worker. */
const LEAD_ONLY = ['start_task', 'list_tasks', ...Object.keys(ON_OWN_WORKER), 'read_transcript']

const workerTools = () =>
  new Set(toolsForAgent({ seti_control: 'self', delegated_by: randomUUID() }, 'none').map((e) => e.name))

describe('the Self level, with workers', () => {
  it('is one of three levels', () => {
    expect(SETI_CONTROL_LEVELS).toEqual(['off', 'self', 'full'])
  })

  it('offers each seti tool at the levels that can use it, a worker none that start agents', () => {
    const at = Object.fromEntries(SETI_CONTROL_LEVELS.map((level) => [level, namesAt(level)]))
    const worker = workerTools()
    const every = new Set([...SETI_TOOLS, ...toolsFor('full')].map((entry) => entry.name))
    for (const name of every) {
      const off = EVERY_AGENT.some((entry) => entry.name === name) || name === 'read_team_chat'
      expect(at.off?.has(name), `${name} at off`).toBe(off)
      expect(!off || worker.has(name), `${name} for a worker`).toBe(true)
      expect(at.self?.has(name), `${name} at self`).toBe(worker.has(name) || LEAD_ONLY.includes(name))
      expect(at.full?.has(name), `${name} at full`).toBe(true)
    }
    for (const name of LEAD_ONLY) {
      expect(worker.has(name), name).toBe(false)
    }
    expect(worker.has('post_team_chat')).toBe(true)
    for (const name of ['delete_agent', 'restore_agent', 'rewind_agent', 'remove_plugin']) {
      expect(at.self?.has(name), name).toBe(false)
    }
    for (const level of ['off', 'self'] as const) {
      const read = toolsFor(level).find((entry) => entry.name === 'read_team_chat')
      expect(Object.keys(read?.input ?? {}), `read_team_chat at ${level}`).toEqual(['receipt'])
    }
  })

  it('keeps the tools that change an agent on the caller and lets the reads name a worker', () => {
    const workers = new Map(toolsFor('self').map((entry) => [entry.name, entry]))
    for (const [name, key] of Object.entries(ON_ONE_AGENT)) {
      const reads = ON_SELF_OR_WORKER[name] !== undefined
      expect(Object.hasOwn(workers.get(name)?.input ?? {}, key), name).toBe(reads)
    }
    for (const name of READS_SETI) {
      expect(workers.has(name), name).toBe(true)
    }
    expect(workers.get('start_task')?.input).not.toHaveProperty('workspace')
  })

  it('caps live workers and starts an hour for a lead at Self', async () => {
    const lead = await newTask({ level: 'self' })
    for (let i = 0; i < WORKER_LIMITS.live; i += 1) {
      await newTask({ by: lead.id })
    }
    await expect(withinDelegateLimits(lead.id, async () => Promise.resolve('started'))).rejects.toThrow(/not archived/)
    const busy = await newTask({ level: 'self' })
    for (let i = 0; i < WORKER_LIMITS.perHour; i += 1) {
      await newTask({ by: busy.id, archived: true })
    }
    await expect(withinDelegateLimits(busy.id, async () => Promise.resolve('started'))).rejects.toThrow(/last hour/)
    const full = await newTask({ level: 'full' })
    for (let i = 0; i < WORKER_LIMITS.live; i += 1) {
      await newTask({ by: full.id })
    }
    expect(await withinDelegateLimits(full.id, async () => Promise.resolve('started'))).toBe('started')
  })

  it('refuses a start by a worker, whatever level the user gave it', async () => {
    const lead = await newTask({ level: 'self' })
    for (const level of SETI_CONTROL_LEVELS) {
      const worker = await newTask({ level, by: lead.id })
      await expect(withinDelegateLimits(worker.id, async () => Promise.resolve('started'))).rejects.toThrow(
        /Another agent started you/,
      )
    }
  })
})

describe.each(RUNTIMES)('a %s lead at Self, through the gate', (runtime) => {
  async function world() {
    const lead = await newTask({ level: 'self', runtime })
    await listSessionTools(lead)
    const other = await newTask({ level: 'full' })
    return {
      lead,
      own: await newTask({ by: lead.id, runtime: 'gemini' }),
      othersWorker: await newTask({ by: other.id }),
      users: await newTask(),
    }
  }

  it('acts on its own worker and refuses another agent, its worker and a user-started agent', async () => {
    const { lead, own, othersWorker, users } = await world()
    for (const tool of ['stop_task', 'hand_over_updates', 'get_task', 'read_transcript']) {
      const ran = await viaGate(lead, tool, { task: own.id })
      expect(ran.text, `${tool} own`).not.toContain(OUTSIDE)
      expect(ran.isError && !IDLE_REFUSES.has(tool), `${tool} own: ${ran.text}`).toBe(false)
      for (const target of [othersWorker, users]) {
        const refused = await viaGate(lead, tool, { task: target.id })
        expect(refused, `${tool} other`).toMatchObject({ isError: true })
        expect(refused.text).toContain(OUTSIDE)
        expect(refused.text).not.toContain(target.title)
      }
    }
  })

  it('refuses acting on itself and lets it read itself', async () => {
    const { lead } = await world()
    expect((await viaGate(lead, 'stop_task', { task: lead.id })).text).toContain('You cannot stop yourself')
    expect((await viaGate(lead, 'get_task', {})).isError).toBe(false)
  })

  it('refuses a tool only Full has, and reads an archived worker without acting on it', async () => {
    const { lead } = await world()
    const gone = await newTask({ by: lead.id, archived: true })
    expect((await viaGate(lead, 'delete_agent', { task: gone.id })).text).toContain('delete_agent not found')
    const unlisted = await callSetiTool(setiToolNamed('delete_agent'), lead.id, { task: gone.id })
    expect(unlisted.content[0]?.text).toContain('your Seti control is Self')
    expect((await viaGate(lead, 'read_transcript', { task: gone.id })).isError).toBe(false)
    expect((await viaGate(lead, 'stop_task', { task: gone.id })).isError).toBe(true)
  })

  it('gives its worker no tool that starts or manages agents', async () => {
    const { lead } = await world()
    const worker = await newTask({ by: lead.id, runtime })
    await listSessionTools(worker)
    for (const tool of ['start_task', 'stop_task', 'archive_agent', 'list_tasks']) {
      const refused = await viaGate(worker, tool, { task: lead.id, prompt: 'look around' })
      expect(refused.isError, `${tool}: ${refused.text}`).toBe(true)
    }
  })

  it('lists only itself and its workers', async () => {
    const { lead, own, users } = await world()
    const listed = await viaGate(lead, 'list_tasks', {})
    expect(listed.text).toContain(own.id)
    expect(listed.text).toContain(lead.id)
    expect(listed.text).not.toContain(users.id)
  })
})
