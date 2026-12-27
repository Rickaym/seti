import { randomUUID } from 'node:crypto'
import type { Question, Task, TaskStatus } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { archiveTask } from './archive.js'
import { messages, sql, tasks } from './db.js'
import { answerQuestions } from './question-answers.js'
import { afterRewind } from './question-lifecycle.js'
import { compactWithQuestions, openQuestionsPreface } from './question-reminders.js'
import { auditEvents } from './store/audit.js'
import { questions } from './store/questions.js'
import { restartCuts } from './store/restart.js'
import { rewinds } from './store/rewinds.js'
import { userWords } from './store/user-words.js'
import { refreshBlocked } from './task-blocked.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<Record<string, unknown>>()), query: fake.query }
})

createApp()

async function newTask(status: TaskStatus = 'idle'): Promise<Task> {
  const id = `ask-life-${randomUUID()}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await tasks.setStatus(id, status, null)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function asked(taskId: string, header: string): Promise<Question> {
  const groupId = randomUUID()
  const [question] = await questions.open([
    {
      id: randomUUID(),
      group_id: groupId,
      task_id: taskId,
      subagent_id: null,
      tool_use_id: `ask_question:toolu_${groupId.slice(0, 8)}`,
      position: 0,
      header,
      prompt: `${header} now?`,
      kind: 'yes_no',
      multi: false,
      options: [
        { label: 'Yes', description: null },
        { label: 'No', description: null },
      ],
    },
  ])
  if (question === undefined) {
    throw new Error('no question')
  }
  return question
}

const statusOf = async (question: Question) => (await questions.byIds([question.id]))[0]?.status

const prompt = async (taskId: string, text: string) =>
  messages.insert(taskId, { kind: 'prompt', payload: { text } }, [])

describe('questions asked in one millisecond', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('list in the order they were asked, in the agent, in all, and newest first', async () => {
    const task = await newTask()
    const headers = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    for (const header of headers) {
      await asked(task.id, header)
    }
    const names = (list: readonly Question[]) => list.map((question) => question.header)
    expect(names(await questions.openList(task.id))).toEqual(headers)
    expect(names((await questions.openList()).filter((question) => question.task_id === task.id))).toEqual(headers)
    expect(names(await questions.forTask(task.id))).toEqual(headers.toReversed())
  })

  it("take the clock's own time again once it was set back", async () => {
    const task = await newTask()
    await asked(task.id, 'Before')
    const back = Date.now() - 60 * 60 * 1000
    vi.useFakeTimers({ toFake: ['Date'], now: back })
    expect((await asked(task.id, 'After')).created_at).toBe(new Date(back).toISOString())
  })
})

describe("an ask_question's life", () => {
  it('stays open through a stop, holding the stopped agent in Needs you', async () => {
    const task = await newTask('stopped')
    const question = await asked(task.id, 'Ship')
    expect(await refreshBlocked(task.id)).toBe('Asks a question: Ship now?')
    expect(await statusOf(question)).toBe('open')
  })

  it('holds nothing while the turn goes on by itself: waiting, or cut off and queued to resume', async () => {
    const task = await newTask('waiting')
    await asked(task.id, 'Ship')
    expect(await refreshBlocked(task.id)).toBeNull()
    await tasks.setStatus(task.id, 'interrupted', null)
    await sql`INSERT INTO resume_queue (task_id, kind, background) VALUES (${task.id}, 'user', 0)`
    expect(await restartCuts.queued(task.id)).toBe(true)
    expect(await refreshBlocked(task.id)).toBeNull()
    await sql`DELETE FROM resume_queue WHERE task_id = ${task.id}`
    expect(await refreshBlocked(task.id)).toBe('Asks a question: Ship now?')
  })

  it('expires when its agent is archived, with the expiry audited', async () => {
    const task = await newTask()
    const question = await asked(task.id, 'Ship')
    await archiveTask(task.id, { actor: 'user', removeWorktree: false })
    await vi.waitFor(async () => {
      expect(await statusOf(question)).toBe('expired')
    })
    await auditEvents.settled()
    expect((await auditEvents.latest('task.question_expired'))?.detail).toMatchObject({
      group_id: question.group_id,
      reason: 'the agent was archived',
    })
  })

  it('expires when a rewind takes back the turn that asked it, and only then', async () => {
    const task = await newTask()
    // The rewind interval includes both endpoints. Keep the prior question in a distinct millisecond.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 1 })
    const before = await asked(task.id, 'Keep').finally(() => vi.useRealTimers())
    const first = await prompt(task.id, 'Write the notes')
    const rewound = await asked(task.id, 'Ship')
    const last = await prompt(task.id, 'And the changelog')
    const rewind = await rewinds.insert({
      task_id: task.id,
      prompt_message_id: first.id,
      last_message_id: last.id,
      message_count: 2,
      prompt_text: 'Write the notes',
      restore: 'conversation',
      state: 'pending',
      resume_at: null,
      drops_turn: null,
      files_changed: [],
    })
    await afterRewind(task.id, rewind.id)
    expect([await statusOf(before), await statusOf(rewound)]).toEqual(['open', 'expired'])
  })

  it("keeps the user's answer citable, until a rewind takes back the turn that asked it", async () => {
    const task = await newTask()
    const first = await prompt(task.id, 'Write the notes')
    const question = await asked(task.id, 'Ship')
    await answerQuestions({ items: [{ id: question.id, action: 'answer', selected: ['Yes'], other: null }] })
    const last = await prompt(task.id, 'And the changelog')
    const now = new Date(Date.now() + 1000).toISOString()
    expect((await userWords.answers(task.id, 10, now)).map((row) => row.id)).toEqual([question.id])
    await sql`INSERT INTO task_rewind (task_id, prompt_message_id, last_message_id, message_count, prompt_text,
        restore, state, files_changed, created_at)
      VALUES (${task.id}, ${first.id}, ${last.id}, 2, 'Write the notes', 'conversation', 'applied', '[]', ${now})`
    expect(await userWords.answers(task.id, 10, now)).toEqual([])
    expect(await userWords.answerStands(task.id, question.id)).toBe(false)
  })

  it('is named at the start of each turn and kept through compaction while it is open', async () => {
    const task = await newTask()
    await asked(task.id, 'Ship')
    await asked(task.id, 'Tag')
    expect(await openQuestionsPreface(task.id)).toEqual({
      text:
        'Your questions still wait for the user in Seti: "Ship", "Tag". Their answers reach you as a message ' +
        'from Seti; do not ask them again.',
      count: 0,
    })
    expect(await compactWithQuestions(task.id, null)).toContain('still wait for the user: "Ship", "Tag"')
    expect(await compactWithQuestions(task.id, 'Keep the plan.')).toMatch(/^Keep the plan\.\n\nKeep in the summary/)
    const other = await newTask()
    expect(await openQuestionsPreface(other.id)).toBeNull()
    expect(await compactWithQuestions(other.id, null)).toBeNull()
  })

  it('is answered only by the user or the EA on the user word, never by an agent', async () => {
    const task = await newTask()
    const agent = await newTask()
    const question = await asked(task.id, 'Ship')
    const items = [{ id: question.id, action: 'answer' as const, selected: ['Yes'], other: null }]
    await expect(asAgent(agent, async () => answerQuestions({ items }))).rejects.toMatchObject({ status: 403 })
    expect(await statusOf(question)).toBe('open')
  })
})
