import { randomUUID } from 'node:crypto'
import type { Question, Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { settleAll } from './question-delivery.js'
import { runTurn } from './runner.js'
import { toolsFor } from './seti-tools/levels.js'
import { callSetiTool } from './seti-tools/server.js'
import { questions } from './store/questions.js'
import { waitIdle } from './wait-idle.js'

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { fake }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.fake.query,
}))

createApp()

const OPTIONS = [{ label: 'Yes' }, { label: 'No' }]
const tool = toolsFor('off').find((each) => each.name === 'ask_question')

async function newTask(): Promise<Task> {
  const id = `ask-restart-${randomUUID()}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await runTurn(id, 'look around')
  await waitIdle(id)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function ask(task: Task, header: string): Promise<Question> {
  if (tool === undefined) {
    throw new Error('ask_question is missing')
  }
  const input = { questions: [{ question: `${header} now?`, header, options: OPTIONS }] }
  await callSetiTool(tool, task.id, input, { callId: `toolu_${randomUUID().slice(0, 8)}` })
  const found = (await questions.openList(task.id)).find((question) => question.header === header)
  if (found === undefined) {
    throw new Error('not asked')
  }
  return found
}

const answerItem = (question: Question) => ({
  question,
  item: { action: 'answer' as const, id: question.id, selected: ['Yes'], other: null },
})

/**
 * The agent's updates that carry answers; the second app this test builds in one process also
 * reports edits to the shared workspace, which are updates of another kind.
 */
const answerUpdates = async (taskId: string) =>
  (await messages.page(taskId, 50)).messages.filter(
    (row) => row.kind === 'input' && row.payload.source === 'seti' && row.payload.kind === 'answered',
  )

const reads = (header: string) =>
  sdk.fake.prompts.filter((text) => text.includes('<seti-answer') && text.includes(`${header} now?`))

/** What a fresh start does, in fresh modules: keep what waits, then hand over what is unread. */
async function restart(taskId: string): Promise<void> {
  vi.resetModules()
  const fresh = await import('./app.js')
  fresh.createApp()
  await (await import('./restart-waits.js')).keepLeftoverRequests()
  await (await import('./inputs.js')).wakeWaiting()
  await (await import('./wait-idle.js')).waitIdle(taskId)
}

describe('answers across a restart, through the startup path', () => {
  it('hands over answers settled just before the restart, once, and writes an update a fault left out', async () => {
    const task = await newTask()
    const ship = await ask(task, 'Ship')
    const tag = await ask(task, 'Tag')
    await settleAll([answerItem(ship)], 'user')
    await questions.answer(tag.id, { selected: ['No'], other: null }, 'user')
    expect(await answerUpdates(task.id)).toHaveLength(1)

    await restart(task.id)
    expect(reads('Ship')).toHaveLength(1)
    expect(reads('Tag')).toHaveLength(1)
    expect(await answerUpdates(task.id)).toHaveLength(2)

    await restart(task.id)
    expect(reads('Ship')).toHaveLength(1)
    expect(reads('Tag')).toHaveLength(1)
    expect(await answerUpdates(task.id)).toHaveLength(2)
  })
})
