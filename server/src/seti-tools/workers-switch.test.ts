import { randomUUID } from 'node:crypto'
import { auditQuery, type SetiControlLevel, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { WORKERS_OFF, withinDelegateLimits } from '../crew/delegate-limits.js'
import { sql, tasks } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { updateTask } from '../task-actions.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { setiToolNamed } from './catalog.js'
import { STARTS_AGENTS, toolsForAgent } from './levels.js'
import { callSetiTool, sessionTools, setiToolsContext } from './server.js'
import { leadingOf } from './workers.js'

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('../fake-sdk.js')
  return new FakeSdk(function* () {
    yield fakeResult()
  })
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const { sendRaw } = userApi(app)

async function newTask(
  opts: { level?: SetiControlLevel; workers?: boolean; by?: string; archived?: boolean } = {},
): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title: `Switch ${id.slice(0, 8)}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
    ...(opts.level === undefined ? {} : { seti_control: opts.level }),
    ...(opts.workers === undefined ? {} : { workers: opts.workers }),
    ...(opts.by === undefined ? {} : { delegated_by: opts.by }),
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

const names = async (task: Task) => new Set((await sessionTools(task)).map((entry) => entry.name))

const patch = async (id: string, body: unknown, auth: Record<string, string>) =>
  sendRaw('PATCH', `/tasks/${id}`, body, auth)

const textOf = (result: { content: { text: string }[] }) => result.content.map((block) => block.text).join('')

describe('the Workers switch', () => {
  it('is off for a new agent, which then gets no tool that starts or manages workers', async () => {
    const task = await newTask()
    expect(task.workers).toBe(false)
    expect(await leadingOf(task)).toBe('none')
    const tools = await names(task)
    for (const name of ['start_task', 'list_tasks', 'await_agent', 'archive_agent', 'post_team_chat']) {
      expect(tools.has(name), name).toBe(false)
    }
    expect(tools.has('get_task')).toBe(true)
  })

  it('gives the tools that start agents only while it is on, at Self and at Full', async () => {
    for (const level of ['self', 'full'] as const) {
      const on = await names(await newTask({ level, workers: true }))
      const off = await names(await newTask({ level }))
      expect(on.has('start_task'), level).toBe(true)
      for (const name of STARTS_AGENTS) {
        expect(off.has(name), `${level} ${name}`).toBe(false)
      }
    }
    expect(await names(await newTask({ level: 'full' }))).toContain('stop_task')
  })

  it('does nothing at Seti control Off or for a worker', async () => {
    expect(await leadingOf(await newTask({ level: 'off', workers: true }))).toBe('none')
    const lead = await newTask({ workers: true })
    const worker = await newTask({ by: lead.id, workers: true })
    expect(await leadingOf(worker)).toBe('none')
    expect(toolsForAgent(worker, 'starts').map((entry) => entry.name)).not.toContain('start_task')
  })

  it('off, keeps a lead reaching its live workers without starting new ones', async () => {
    const lead = await newTask()
    await newTask({ by: lead.id })
    expect(await leadingOf(lead)).toBe('keeps')
    const tools = await names(lead)
    expect(tools.has('start_task')).toBe(false)
    for (const name of ['list_tasks', 'await_agent', 'archive_agent', 'post_team_chat']) {
      expect(tools.has(name), name).toBe(true)
    }
    const done = await newTask()
    await newTask({ by: done.id, archived: true })
    expect(await leadingOf(done)).toBe('none')
  })

  it('tells the agent in one sentence why it cannot start agents, and only while it cannot', async () => {
    const offNote = 'Your Workers switch is off, so you cannot start Seti agents; the user can turn on Workers'
    for (const level of ['self', 'full'] as const) {
      const off = await setiToolsContext((await newTask({ level })).id)
      expect(off, level).toContain(offNote)
      expect(off?.match(/Workers switch/g), level).toHaveLength(1)
      const on = await setiToolsContext((await newTask({ level, workers: true })).id)
      expect(on, level).not.toContain('Workers switch is off')
      expect(on, level).not.toContain('cannot start')
    }
    expect(await setiToolsContext((await newTask({ workers: true })).id)).toContain('You may start workers')
    const lead = await newTask()
    await newTask({ by: lead.id })
    expect(await setiToolsContext(lead.id)).toContain(`${offNote} in your Access settings. Meanwhile you manage only`)
    const worker = await newTask({ level: 'full', by: lead.id, workers: true })
    const context = await setiToolsContext(worker.id)
    expect(context).toContain('Another agent started you, so you cannot start agents.')
    expect(context).not.toContain('Workers switch')
  })
})

describe('a start by an agent whose Workers switch is off', () => {
  it('is refused by the tool call and by the start itself', async () => {
    const lead = await newTask({ level: 'full' })
    const refused = await callSetiTool(setiToolNamed('start_task'), lead.id, { prompt: 'look around' })
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toBe(WORKERS_OFF)
    const start = vi.fn(async () => Promise.resolve('started'))
    await expect(withinDelegateLimits(lead.id, start)).rejects.toMatchObject({ status: 403, message: WORKERS_OFF })
    expect(start).not.toHaveBeenCalled()
    expect(await tasks.listAll()).not.toContainEqual(expect.objectContaining({ delegated_by: lead.id }))
  })
})

describe('who turns the Workers switch', () => {
  it('lets the user and the EA turn it, audited and noted in the transcript', async () => {
    const task = await newTask()
    expect((await patch(task.id, { workers: true }, USER_AUTH)).status).toBe(200)
    expect((await tasks.get(task.id))?.workers).toBe(true)
    expect((await patch(task.id, { workers: false }, EA_AUTH)).status).toBe(200)
    expect((await tasks.get(task.id))?.workers).toBe(false)
    const [event] = (await auditEvents.page(auditQuery.parse({ kind: 'task.access_changed', limit: 1 }))).events
    expect(event).toMatchObject({ subject_id: task.id, detail: { workers: false, via: 'ea' } })
  })

  it('refuses the EA an agent started with it on', async () => {
    const res = await sendRaw('POST', '/tasks', { prompt: 'hi', workers: true }, EA_AUTH)
    expect(res.status).toBe(403)
  })

  it('never lets an agent turn it, for itself or another agent, even at Full', async () => {
    const caller = await newTask({ level: 'full' })
    const other = await newTask()
    for (const target of [caller, other]) {
      await expect(asAgent(caller, async () => updateTask(target.id, { workers: true }))).rejects.toThrow(
        "Agents cannot turn an agent's workers on or off",
      )
      expect((await tasks.get(target.id))?.workers).toBe(false)
    }
  })
})
