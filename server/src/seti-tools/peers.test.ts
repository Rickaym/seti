import { randomUUID } from 'node:crypto'
import type { SetiControlLevel, Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { sql, tasks } from '../db.js'
import { agentWaits } from '../store/agent-waits.js'
import { teamMembers } from '../store/team.js'
import { ensureMember } from '../team.js'
import { toolsFor } from './levels.js'
import { callSetiTool } from './server.js'

createApp()

async function newTask(
  opts: { level?: SetiControlLevel; by?: string; archived?: boolean; prs?: string[] } = {},
): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title: `Peer ${id.slice(0, 8)}`,
    repo_id: null,
    cwd: `/tmp/peer-${id.slice(0, 8)}`,
    worktree: false,
    pr_urls: opts.prs ?? [],
    ...(opts.level === undefined ? {} : { seti_control: opts.level }),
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

async function call(caller: Task, name: string, args: unknown = {}) {
  const entry = toolsFor('full').find((tool) => tool.name === name)
  if (!entry) {
    throw new Error(`no seti tool ${name}`)
  }
  const result = await callSetiTool(entry, caller.id, args)
  return { text: result.content.map((block) => block.text).join(''), isError: 'isError' in result }
}

interface Seen {
  handle: string
  name: string
  status: string
  [key: string]: unknown
}

async function statusOf(caller: Task): Promise<Seen[]> {
  const result = await call(caller, 'list_agent_status')
  expect(result.isError, result.text).toBe(false)
  return JSON.parse(result.text) as Seen[]
}

const SHOWN = new Set(['handle', 'name', 'role', 'status', 'needs_user', 'waiting_for', 'continues_at'])

describe('list_agent_status', () => {
  it("shows an agent at Off its peers' status and nothing private", async () => {
    const caller = await newTask({ level: 'off' })
    const peer = await newTask({ prs: ['https://github.com/o/r/pull/7'] })
    await tasks.setStatus(peer.id, 'error', 'Agent crashed: token abc in the log')
    await tasks.setStatusLine(peer.id, 'running e2e')
    const seen = await statusOf(caller)
    const entry = seen.find((row) => row.name === peer.title)
    expect(entry).toMatchObject({
      handle: `@${(await ensureMember(peer)).handle}`,
      status: 'error',
      needs_user: true,
      status_line: 'running e2e',
    })
    expect(Object.keys(entry ?? {}).filter((key) => !SHOWN.has(key))).toEqual(['status_line', 'since'])
    for (const hidden of [peer.id, peer.cwd, 'pull/7', 'token abc']) {
      expect(JSON.stringify(seen)).not.toContain(hidden)
    }
    expect(seen.some((row) => row.name === caller.title)).toBe(false)
  })

  it('lists no archived agent and keeps a muted agent status line its own', async () => {
    const caller = await newTask()
    const muted = await newTask()
    const gone = await newTask({ archived: true })
    await ensureMember(muted)
    await teamMembers.setMuted(muted.id, true)
    await tasks.setStatusLine(muted.id, 'look at me')
    const seen = await statusOf(caller)
    expect(seen.find((row) => row.name === muted.title)).not.toHaveProperty('status_line')
    expect(seen.some((row) => row.name === gone.title)).toBe(false)
  })

  it('refuses an agent that is not in the group chat', async () => {
    const outside = await newTask({ archived: true })
    const result = await call(outside, 'list_agent_status')
    expect(result).toMatchObject({ isError: true })
    expect(result.text).toContain('not in the group chat')
  })

  it('is offered at every Seti control level', () => {
    for (const level of ['off', 'self', 'full'] as const) {
      expect(toolsFor(level).map((tool) => tool.name)).toEqual(
        expect.arrayContaining(['list_agent_status', 'await_agent']),
      )
    }
  })
})

describe('await_agent below Full', () => {
  it('waits on any agent in the group chat by @handle, at Off and at Self', async () => {
    const peer = await newTask()
    const handle = (await ensureMember(peer)).handle
    for (const level of ['off', 'self'] as const) {
      const caller = await newTask({ level })
      const result = await call(caller, 'await_agent', { task: `@${handle}` })
      expect(result, `${level}: ${result.text}`).toMatchObject({ isError: false })
      expect(await agentWaits.count(caller.id)).toBe(1)
    }
  })

  it('refuses an agent outside the group chat and a caller outside it', async () => {
    const caller = await newTask({ level: 'self' })
    const gone = await newTask({ archived: true })
    const refused = await call(caller, 'await_agent', { task: gone.id })
    expect(refused).toMatchObject({ isError: true })
    expect(refused.text).toContain('No agent in the group chat matches')
    const outside = await newTask({ level: 'self', archived: true })
    expect((await call(outside, 'await_agent', { task: caller.id })).text).toContain('not in the group chat')
    expect(await agentWaits.count(caller.id)).toBe(0)
  })

  it('names no agent and no id to probes, and never matches an archived agent', async () => {
    const live = await newTask()
    const twin = await newTask()
    const gone = await newTask({ archived: true })
    const goneHandle = (await ensureMember(gone)).handle
    const probes = ['Pee', live.id.slice(0, 6), live.title.slice(0, 10), gone.title, `@${goneHandle}`, gone.id]
    for (const level of ['off', 'self'] as const) {
      const caller = await newTask({ level })
      for (const probe of probes) {
        const refused = await call(caller, 'await_agent', { task: probe })
        expect(refused, `${level} ${probe}`).toMatchObject({ isError: true })
        expect(refused.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
        for (const title of [live.title, twin.title, gone.title]) {
          expect(refused.text).not.toContain(title)
        }
      }
      expect(await agentWaits.count(caller.id)).toBe(0)
    }
  })

  it('still refuses waiting on itself', async () => {
    const caller = await newTask({ level: 'off' })
    expect((await call(caller, 'await_agent', { task: caller.id })).text).toContain('You cannot wait for yourself')
  })
})

describe('await_agent at Full', () => {
  it('waits on any live agent as before', async () => {
    const caller = await newTask({ level: 'full' })
    const target = await newTask()
    expect(await call(caller, 'await_agent', { task: target.title })).toMatchObject({ isError: false })
    expect(await agentWaits.count(caller.id)).toBe(1)
  })
})
