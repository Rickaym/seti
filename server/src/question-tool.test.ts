import { randomUUID } from 'node:crypto'
import { SETI_CONTROL_LEVELS, type AnswerQuestionsResult, type Question, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { nodeLink } from './node-link.js'
import { stopForRestart } from './restart-state.js'
import { toolsFor } from './seti-tools/levels.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { permissionRequests } from './store/permissions.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const app = createApp()
const headers = { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' }

const PUSH = 'Should I push the fix to main?'
const CHECKS = 'Which checks should I run first?'
const INPUT = {
  questions: [
    {
      question: PUSH,
      header: 'Push',
      options: [
        { label: 'Yes', description: 'Push it now' },
        { label: 'No', description: 'Keep it local' },
      ],
    },
    {
      question: CHECKS,
      header: 'Checks',
      multiSelect: true,
      options: [{ label: 'Unit' }, { label: 'Lint' }, { label: 'E2E' }],
    },
  ],
}

const tool = toolsFor('off').find((each) => each.name === 'ask_question')

async function newTask(): Promise<Task> {
  const id = `ask-question-${randomUUID()}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function call<T>(method: string, path: string, body?: unknown, auth: object = USER_AUTH): Promise<T> {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { ...headers, ...auth },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await res.json()) as { data: T; error?: { detail: string } }
  if (res.status !== 200) {
    throw new Error(`${String(res.status)} ${json.error?.detail ?? ''}`)
  }
  return json.data
}

/** Calls ask_question as the agent's runtime does through Seti's tool server. */
async function ask(task: Task, signal?: AbortSignal, input: unknown = INPUT, callId?: string) {
  if (tool === undefined) {
    throw new Error('ask_question is missing')
  }
  return callSetiTool(tool, task.id, input, { signal, callId })
}

/** The agent's open questions once its call holds it in Needs you. */
async function asked(taskId: string): Promise<Question[]> {
  return vi.waitFor(
    async () => {
      const open = await call<Question[]>('GET', `/questions?task_id=${taskId}`)
      expect(open).toHaveLength(2)
      expect((await call<Task>('GET', `/tasks/${taskId}`)).blocked).not.toBeNull()
      return open
    },
    { interval: 10 },
  )
}

const pick = async (open: readonly Question[], auth: object = USER_AUTH) =>
  call<AnswerQuestionsResult>(
    'POST',
    '/questions/answers',
    {
      items: open.map((q) =>
        q.multi
          ? { action: 'answer', id: q.id, selected: ['Unit'], other: 'and the smoke run' }
          : { action: 'answer', id: q.id, selected: ['Yes'], other: null },
      ),
    },
    auth,
  )

const textOf = (result: { content: { text: string }[] }) => result.content[0]?.text ?? ''

describe('ask_question', () => {
  it('reaches every agent at every Seti control level', () => {
    for (const level of SETI_CONTROL_LEVELS) {
      expect(toolsFor(level).map((each) => each.name)).toContain('ask_question')
    }
  })

  it('records the same question group a native question makes and returns the answers', async () => {
    const task = await newTask()
    const result = ask(task)
    const open = await asked(task.id)
    expect(open.map((q) => [q.header, q.kind, q.multi])).toEqual([
      ['Push', 'yes_no', false],
      ['Checks', 'choice', true],
    ])
    expect(open.every((q) => q.tool_use_id.startsWith('ask_question:'))).toBe(true)
    await auditEvents.settled()
    expect((await auditEvents.latest('task.question_asked'))?.subject_id).toBe(task.id)
    expect((await pick(open)).resumed).toEqual([{ task_id: task.id, task_title: task.title }])
    const done = await result
    expect(done.isError).toBeUndefined()
    expect(JSON.parse(textOf(done))).toEqual({ answers: { [PUSH]: 'Yes', [CHECKS]: ['Unit', 'and the smoke run'] } })
    expect((await call<Task>('GET', `/tasks/${task.id}`)).blocked).toBeNull()
  })

  it("names the runtime's call id on its questions, so the transcript shows them at the call", async () => {
    const task = await newTask()
    const result = ask(task, undefined, INPUT, 'toolu_01AskCall')
    const open = await asked(task.id)
    expect(open.map((q) => q.tool_use_id)).toEqual(['ask_question:toolu_01AskCall', 'ask_question:toolu_01AskCall'])
    await pick(open)
    await result
  })

  it('takes the answer the EA relays', async () => {
    const task = await newTask()
    const result = ask(task)
    await pick(await asked(task.id), EA_AUTH)
    expect(JSON.parse(textOf(await result))).toMatchObject({ answers: { [PUSH]: 'Yes' } })
    const history = await call<Question[]>('GET', `/questions?task_id=${task.id}&all=true`)
    expect(history.map((q) => q.answered_by)).toEqual(['ea', 'ea'])
  })

  it('tells the agent when the user dismissed every question', async () => {
    const task = await newTask()
    const result = ask(task)
    const open = await asked(task.id)
    await call('POST', '/questions/answers', { items: open.map((q) => ({ action: 'dismiss', id: q.id })) })
    const done = await result
    expect(done.isError).toBe(true)
    expect(textOf(done)).toContain('The user dismissed your questions without answering')
  })

  it('needs no permission request when a runtime asks Seti about the call first', async () => {
    const task = await newTask()
    const decided = {
      callId: 'call-ask',
      kind: 'mcp',
      name: 'mcp__seti__ask_question',
      input: INPUT,
      mcp: { server: 'seti', tool: 'ask_question' },
    }
    expect(await nodeLink.ask(task.id, 'call.decide', { call: decided })).toEqual({ allow: true })
    expect(await permissionRequests.pending(task.id)).toEqual([])
  })

  it('refuses a question with fewer than two options before recording it', async () => {
    const task = await newTask()
    const one = { questions: [{ question: 'Go?', header: 'Go', options: [{ label: 'Yes' }] }] }
    const done = await ask(task, undefined, one)
    expect(done.isError).toBe(true)
    expect(await call<Question[]>('GET', `/questions?task_id=${task.id}&all=true`)).toEqual([])
  })

  it('ends the wait when the turn stops, expiring the questions', async () => {
    const task = await newTask()
    const stop = new AbortController()
    const result = ask(task, stop.signal)
    await asked(task.id)
    stop.abort()
    const done = await result
    expect(done.isError).toBe(true)
    expect(textOf(done)).toContain('Ask again with ask_question')
    const history = await call<Question[]>('GET', `/questions?task_id=${task.id}&all=true`)
    expect(history.map((q) => q.status)).toEqual(['expired', 'expired'])
    expect((await call<Task>('GET', `/tasks/${task.id}`)).blocked).toBeNull()
  })

  it('runs without a permission request, and a node that asks again after a restart waits on the same group', async () => {
    const task = await newTask()
    const frame = {
      type: 'ask' as const,
      id: randomUUID(),
      agent: task.id,
      ask: 'tool.call' as const,
      body: { server: 'seti', tool: 'ask_question', args: INPUT },
    }
    const before = new AbortController()
    const first = nodeLink.answer(frame, before.signal)
    const open = await asked(task.id)
    expect(await permissionRequests.pending(task.id)).toEqual([])
    stopForRestart()
    before.abort()
    await expect(first).rejects.toThrow('aborted')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await call<Question[]>('GET', `/questions?task_id=${task.id}`)).map((q) => q.id)).toEqual(
      open.map((q) => q.id),
    )
    const again = nodeLink.answer(frame, new AbortController().signal)
    await asked(task.id)
    await pick(open)
    expect(JSON.stringify(await again)).toContain('and the smoke run')
    const history = await call<Question[]>('GET', `/questions?task_id=${task.id}&all=true`)
    expect(history).toHaveLength(2)
  })
})
