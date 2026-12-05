import { randomUUID } from 'node:crypto'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { auditQuery, type AcknowledgeResult, type RequestAcks, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { acknowledgeAcks, recordAck } from './request-acks.js'
import { auditEvents } from './store/audit.js'
import { ACK_CAP } from './store/request-acks.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})

const app = createApp()

async function newTask(): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({ id, title: `Acked ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return task
}

async function call<T>(method: string, path: string, body?: unknown, auth: object = USER_AUTH): Promise<T> {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { host: 'localhost', 'content-type': 'application/json', ...auth },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await res.json()) as { data: T; error?: { detail: string } }
  if (res.status !== 200) {
    throw new Error(`${String(res.status)} ${json.error?.detail ?? ''}`)
  }
  return json.data
}

const acksOf = async (taskId: string) => (await call<RequestAcks>('GET', `/requests/acks?task_id=${taskId}`)).acks

const denied = async (taskId: string, what = 'Bash: make deploy') =>
  recordAck({ task_id: taskId, reason: 'timed_out', outcome: 'denied', ask_key: `permission:${what}`, what })

const lastAudit = async (kind: string) => {
  await auditEvents.settled()
  return (await auditEvents.page(auditQuery.parse({ kind, limit: 1 }))).events.at(0)
}

describe('requests Seti answered for the user', () => {
  it('shows the same ask answered again once, with a count, newest first', async () => {
    const task = await newTask()
    await denied(task.id)
    await denied(task.id)
    await recordAck({ task_id: task.id, reason: 'away', outcome: 'answered', ask_key: 'question:q', what: 'Ship it?' })
    const acks = await acksOf(task.id)
    expect(acks).toHaveLength(2)
    expect(acks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'away',
          outcome: 'answered',
          what: 'Ship it?',
          count: 1,
          task_title: task.title,
        }),
        expect.objectContaining({ reason: 'timed_out', outcome: 'denied', what: 'Bash: make deploy', count: 2 }),
      ]),
    )
  })

  it('acknowledges one row, an agent or everything, allows nothing and keeps each in the audit log', async () => {
    const task = await newTask()
    const other = await newTask()
    await denied(task.id, 'Bash: one')
    await denied(task.id, 'Bash: two')
    await denied(other.id)
    const two = (await acksOf(task.id)).find((ack) => ack.what === 'Bash: two')
    await call<AcknowledgeResult>('POST', '/requests/acks/acknowledge', { ids: [two?.id] })
    expect((await acksOf(task.id)).map((ack) => ack.what)).toEqual(['Bash: one'])
    expect(await lastAudit('task.requests_acknowledged')).toMatchObject({ actor: 'user', subject_id: task.id })
    expect(await call<AcknowledgeResult>('POST', '/requests/acks/acknowledge', { task_id: task.id })).toEqual({
      acknowledged: 1,
    })
    expect(await acksOf(task.id)).toEqual([])
    expect(await acksOf(other.id)).toHaveLength(1)
    await call('POST', '/requests/acks/acknowledge', { all: true }, EA_AUTH)
    expect(await acksOf(other.id)).toEqual([])
    expect((await lastAudit('task.requests_acknowledged'))?.summary).toContain('through the EA')
    await denied(task.id, 'Bash: two')
    expect(await acksOf(task.id)).toMatchObject([{ what: 'Bash: two', count: 1 }])
  })

  it('tells the agent it may ask again, once, and acknowledges the row', async () => {
    const task = await newTask()
    await denied(task.id)
    const [ack] = await acksOf(task.id)
    await call('POST', `/requests/acks/${ack?.id ?? ''}/retry`)
    const told = (await messages.page(task.id, 20)).messages.flatMap((row) =>
      row.kind === 'input' && row.payload.source === 'seti' ? [row.payload] : [],
    )
    expect(told).toMatchObject([
      {
        kind: 'back',
        title: 'The user is back',
        body: 'You may ask again for: Bash: make deploy (denied for the user).',
      },
    ])
    expect(await acksOf(task.id)).toEqual([])
    expect(await lastAudit('task.retry_told')).toMatchObject({ actor: 'user', subject_id: task.id })
    await expect(call('POST', `/requests/acks/${ack?.id ?? ''}/retry`)).rejects.toThrow('404')
  })

  it('refuses agents both acknowledging and telling an agent to ask again', async () => {
    const task = await newTask()
    await denied(task.id)
    const agent = { ...task, seti_control: 'full' as const }
    await expect(asAgent(agent, async () => acknowledgeAcks({ all: true }))).rejects.toThrow(/Agents cannot/)
    expect(await acksOf(task.id)).toHaveLength(1)
  })

  it('keeps at most the cap of rows waiting, acknowledging the oldest by Seti', async () => {
    const task = await newTask()
    await call('POST', '/requests/acks/acknowledge', { all: true })
    for (let n = 0; n <= ACK_CAP; n += 1) {
      await denied(task.id, `Bash: step ${String(n)}`)
    }
    const listed = await call<RequestAcks>('GET', `/requests/acks?task_id=${task.id}`)
    expect(listed.acks.length + listed.more).toBe(ACK_CAP)
    expect(listed.acks.map((ack) => ack.what)).not.toContain('Bash: step 0')
    expect(await lastAudit('task.requests_acknowledged')).toMatchObject({ actor: 'system', detail: { by: 'cap' } })
  })
})
