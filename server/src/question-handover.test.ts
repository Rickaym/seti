import { randomUUID } from 'node:crypto'
import type { AnswerQuestionsResult, InputsDismissed, PrInput, Question, Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { deliverInputs } from './inputs.js'
import { reasonIsNews } from './question-pushes.js'
import { whileMoving } from './root-move-guard.js'
import { runTurn } from './runner.js'
import { toolsFor } from './seti-tools/levels.js'
import { callSetiTool } from './seti-tools/server.js'
import { userApi } from './test-api.js'
import { waitIdle } from './wait-idle.js'

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, aborted, fakeResult } = await import('./fake-sdk.js')
  const state = { failStart: false }
  const fake = new FakeSdk(async function* (turn) {
    if (turn.text.includes('hold on')) {
      await aborted(turn.signal)
    }
    yield fakeResult()
  })
  const query = (params: Parameters<typeof fake.query>[0]) => {
    if (state.failStart) {
      throw new Error('spawn claude ENOENT')
    }
    return fake.query(params)
  }
  return { fake, state, query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const { sendOk, sendRaw } = userApi(app)

const SHIP = { question: 'Ship it now?', header: 'Ship', options: [{ label: 'Yes' }, { label: 'No' }] }
const TAG = { question: 'Tag it too?', header: 'Tag', options: [{ label: 'Yes' }, { label: 'No' }] }
const tool = toolsFor('off').find((each) => each.name === 'ask_question')

async function newTask(): Promise<Task> {
  const id = `handover-${randomUUID()}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function ask(task: Task, questions = [SHIP]): Promise<Question[]> {
  if (tool === undefined) {
    throw new Error('ask_question is missing')
  }
  await callSetiTool(tool, task.id, { questions }, { callId: `toolu_${randomUUID().slice(0, 8)}` })
  return sendOk<Question[]>('GET', `/questions?task_id=${task.id}`)
}

const answer = async (open: readonly Question[]) =>
  sendOk<AnswerQuestionsResult>('POST', '/questions/answers', {
    items: open.map((q) => ({ action: 'answer', id: q.id, selected: ['Yes'], other: null })),
  })

const listed = async (taskId: string) => sendOk<Question[]>('GET', `/questions?task_id=${taskId}&all=true`)

const reads = () => sdk.fake.prompts.filter((text) => text.includes('<seti-answer'))

/**
 * Holds a turn of the agent until it is stopped, once the runtime has read the turn's prompt, so
 * what comes later is queued for the turn rather than read with its prompt.
 */
async function holding(task: Task): Promise<void> {
  const before = sdk.fake.prompts.length
  void runTurn(task.id, 'hold on while I work')
  await vi.waitFor(() => {
    expect(sdk.fake.prompts.slice(before).some((text) => text.includes('hold on while I work'))).toBe(true)
  })
}

/** The user's next message, which reads the answers the hand-over could not take. */
async function nextTurnReads(task: Task, before: number): Promise<void> {
  await runTurn(task.id, 'carry on')
  await waitIdle(task.id)
  expect(reads().slice(before)).toHaveLength(1)
  expect((await listed(task.id)).map((q) => q.unread_by_agent)).toEqual([undefined])
}

describe("an ask_question's hand-over that cannot go", () => {
  it('waits, marked unread and out of Needs you, when the queued hand-over is taken back by a stop', async () => {
    const task = await newTask()
    await holding(task)
    const open = await ask(task)
    await answer(open)
    await sendOk('POST', `/tasks/${task.id}/stop`, {})
    await waitIdle(task.id)
    const before = reads().length
    expect((await listed(task.id)).map((q) => [q.status, q.unread_by_agent])).toEqual([['answered', true]])
    expect((await tasks.get(task.id))?.blocked).toBeNull()
    await nextTurnReads(task, before)
  })

  it('waits, marked unread, while the agent folders move, and goes with the next turn', async () => {
    const task = await newTask()
    const open = await ask(task)
    const result = await whileMoving(task.id, async () => answer(open))
    expect(result.resumed).toEqual([])
    expect((await listed(task.id)).map((q) => q.unread_by_agent)).toEqual([true])
    expect((await tasks.get(task.id))?.blocked).toBeNull()
    await nextTurnReads(task, reads().length)
  })

  it('waits, marked unread, when the session cannot start, and goes when the user tries again', async () => {
    const task = await newTask()
    const open = await ask(task)
    sdk.state.failStart = true
    try {
      await answer(open)
      await waitIdle(task.id)
    } finally {
      sdk.state.failStart = false
    }
    expect((await listed(task.id)).map((q) => q.unread_by_agent)).toEqual([true])
    expect((await tasks.get(task.id))?.blocked).toBeNull()
    await nextTurnReads(task, reads().length)
  })
})

/** Answers that wait for the agent after the user stopped the turn that would have read them. */
async function answersWaiting(): Promise<Task> {
  const task = await newTask()
  await holding(task)
  const open = await ask(task)
  await answer(open)
  await sendOk('POST', `/tasks/${task.id}/stop`, {})
  await waitIdle(task.id)
  return task
}

const CI: PrInput = {
  source: 'pr',
  kind: 'ci_failed',
  subject: 'acme/web#7',
  title: 'CI failed on acme/web#7',
  body: 'Failing checks',
  url: 'https://github.com/acme/web/pull/7',
}

describe('dismissing the updates queued for the agent', () => {
  it('keeps the answers to its questions, so nothing is dismissed when only answers wait', async () => {
    const task = await answersWaiting()
    const before = reads().length
    const res = await sendRaw('POST', `/tasks/${task.id}/inputs/dismiss`, { up_to: 1_000_000 })
    expect(res.status).toBe(409)
    await nextTurnReads(task, before)
  })

  it('dismisses the other updates and counts only those', async () => {
    const task = await answersWaiting()
    await sendOk('PATCH', `/tasks/${task.id}`, { input_mode: 'queue' })
    await deliverInputs(task.id, [CI])
    const before = reads().length
    const dismissed = await sendOk<InputsDismissed>('POST', `/tasks/${task.id}/inputs/dismiss`, { up_to: 1_000_000 })
    expect(dismissed).toEqual({ count: 1, sources: ['pr'] })
    await nextTurnReads(task, before)
    expect(sdk.fake.prompts.at(-1)).not.toContain('CI failed on acme/web#7')
  })
})

describe("an ask_question's group settled from two devices at once", () => {
  it('writes its update once, with both answers, whoever settles last', async () => {
    const task = await newTask()
    await runTurn(task.id, 'look around')
    await waitIdle(task.id)
    const open = await ask(task, [SHIP, TAG])
    const before = reads().length
    const sends = await Promise.all(open.map(async (question) => answer([question])))
    expect(sends.flatMap((sent) => sent.resumed.map((agent) => agent.task_id))).toEqual([task.id])
    await waitIdle(task.id)
    const updates = (await messages.page(task.id, 50)).messages.filter((row) => row.kind === 'input')
    expect(updates).toHaveLength(1)
    const [read = ''] = reads().slice(before)
    expect(read.match(/<seti-answer /g)).toHaveLength(2)
  })
})

describe("the user's own stop", () => {
  it('counts the open questions as told, so it pushes nothing about them', async () => {
    const task = await newTask()
    await holding(task)
    await ask(task)
    await sendOk('POST', `/tasks/${task.id}/stop`, {})
    await waitIdle(task.id)
    const stopped = await tasks.get(task.id)
    expect(stopped?.blocked).toBe('Asks a question: Ship it now?')
    expect(stopped === undefined ? true : await reasonIsNews(stopped)).toBe(false)
  })
})
