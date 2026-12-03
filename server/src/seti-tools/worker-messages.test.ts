import { randomUUID } from 'node:crypto'
import type { SetiControlLevel, Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { answerPermission } from '../permission-rules.js'
import { answerQuestions } from '../question-answers.js'
import { supplySecret } from '../secret-questions.js'
import { callSessionTool, listSessionTools } from '../session-tools.js'
import { permissionRules } from '../store/permissions.js'
import { teamMessages } from '../store/team.js'
import { toolsFor } from './levels.js'
import { sessionTools } from './server.js'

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

createApp()

const RUNTIMES = ['claude', 'codex', 'gemini'] as const
type Runtime = (typeof RUNTIMES)[number]
const OUTSIDE = 'You can message only the workers you started and the agent that started you'

async function newTask(
  opts: { level?: SetiControlLevel; runtime?: Runtime; by?: string; workers?: boolean } = {},
): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title: `Msg ${id.slice(0, 8)}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
    ...(opts.level === undefined ? {} : { seti_control: opts.level }),
    ...(opts.runtime === undefined ? {} : { runtime: opts.runtime }),
    ...(opts.by === undefined ? {} : { delegated_by: opts.by }),
    ...(opts.workers === undefined ? {} : { workers: opts.workers }),
  })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

/** Sends a message as the runtime's session does: through the control plane's gate. */
async function send(caller: Task, to: string) {
  await listSessionTools(caller)
  await permissionRules.add(caller.id, 'allow', 'mcp__seti__post_team_chat')
  const args = { text: `Also fix the README ${randomUUID().slice(0, 6)}`, to }
  const answer = await callSessionTool(
    caller.id,
    { server: 'seti', tool: 'post_team_chat', args },
    new AbortController().signal,
  )
  const result = answer.result as { content?: { text?: string }[]; isError?: boolean }
  return { text: (result.content ?? []).map((block) => block.text ?? '').join(''), isError: result.isError === true }
}

const directsTo = async (task: Task) =>
  (await teamMessages.list({ kind: 'task', taskId: task.id }, 50)).filter((message) => message.to_task_id === task.id)

describe.each(RUNTIMES)('messages between a %s lead and its workers, through the gate', (runtime) => {
  it('reach its own worker and refuse the worker of another lead and a user-started agent', async () => {
    const lead = await newTask({ level: 'self', runtime })
    const own = await newTask({ by: lead.id })
    const otherLead = await newTask({ level: 'self' })
    const othersWorker = await newTask({ by: otherLead.id })
    const users = await newTask()
    expect(await send(lead, own.id)).toMatchObject({ isError: false })
    expect(await directsTo(own)).toHaveLength(1)
    for (const target of [othersWorker, users]) {
      const refused = await send(lead, target.id)
      expect(refused).toMatchObject({ isError: true })
      expect(refused.text).toContain(OUTSIDE)
      expect(await directsTo(target)).toHaveLength(0)
    }
  })

  it('let a worker reply to its lead and to nobody else', async () => {
    const lead = await newTask({ level: 'self' })
    const worker = await newTask({ by: lead.id, runtime })
    const sibling = await newTask({ by: lead.id })
    const users = await newTask()
    expect((await sessionTools(worker)).map((entry) => entry.name)).toContain('post_team_chat')
    expect(await send(worker, lead.title)).toMatchObject({ isError: false })
    expect(await directsTo(lead)).toHaveLength(1)
    for (const target of [sibling, users]) {
      expect((await send(worker, target.id)).text).toContain(OUTSIDE)
    }
  })
})

describe('a lead and its workers', () => {
  it('get no message tool at Off or without workers, and at Self reach no agent but their own', async () => {
    const off = await newTask({ level: 'off' })
    expect((await sessionTools(off)).map((entry) => entry.name)).not.toContain('post_team_chat')
    expect((await send(off, 'anyone')).isError).toBe(true)
    expect((await sessionTools(await newTask())).map((entry) => entry.name)).not.toContain('post_team_chat')
    const plain = await newTask({ workers: true })
    const other = await newTask()
    expect((await sessionTools(plain)).map((entry) => entry.name)).toContain('post_team_chat')
    expect((await send(plain, other.id)).text).toContain(OUTSIDE)
  })

  it('never answer the permission requests, questions or secret requests of a worker', async () => {
    const lead = await newTask({ level: 'self' })
    const worker = await newTask({ by: lead.id })
    const asLead = async <T>(fn: () => Promise<T>) => asAgent(lead, fn)
    await expect(asLead(async () => answerPermission(worker, 'any', { decision: 'allow' }))).rejects.toThrow(
      /Agents cannot answer permission requests/,
    )
    await expect(asLead(async () => answerQuestions({ items: [] }))).rejects.toThrow(/Agents cannot/)
    await expect(asLead(async () => supplySecret('any', 'value'))).rejects.toThrow(/Agents cannot/)
    const names = toolsFor('self').map((entry) => entry.name)
    expect(names.filter((name) => /answer|approve|allow|supply|secret_value/.test(name))).toEqual([])
  })
})
