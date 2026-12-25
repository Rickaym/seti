import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, Question, Task } from '@seti/shared'
import { ANSWERS_REPLY, WORK_ON_PROMPT } from './fake-answers.js'
import { setiPrompt } from './fake-claude.js'
import { apiData, expect, unique } from './fixtures.js'
import { askingAgent, lastReply } from './questions.js'
import { fetchFresh } from './subtasks.js'

export const SHIP_QUESTION = 'Ship the release now?'
export const CHECKS_QUESTION = 'Which checks should run first?'

const SHIP = {
  question: SHIP_QUESTION,
  header: 'Ship',
  options: [
    { label: 'Yes', description: 'Tag and publish it' },
    { label: 'No', description: 'Wait for the next batch' },
  ],
}

const CHECKS = {
  question: CHECKS_QUESTION,
  header: 'Checks',
  multiSelect: true,
  options: [{ label: 'Unit' }, { label: 'Lint' }, { label: 'E2E' }],
}

/**
 * Starts an agent that asks through Seti's ask_question and ends its turn, and waits until that
 * puts it in Needs you.
 */
export const setiAsker = async (request: APIRequestContext, name: string, both = false): Promise<Task> =>
  askingAgent(request, name, setiPrompt('ask_question', { questions: both ? [SHIP, CHECKS] : [SHIP] }))

/**
 * Starts an agent that asks through ask_question and works on until the answers join its turn,
 * and waits until its question is open while it runs out of Needs you.
 */
export async function workingAsker(request: APIRequestContext, name: string): Promise<Task> {
  const prompt = `${WORK_ON_PROMPT}, then ${setiPrompt('ask_question', { questions: [SHIP] })}`
  const response = await request.post('/api/tasks', { data: { title: unique(name), prompt, sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const task = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Question[]>(request, `/questions?task_id=${task.id}`)).length).toBe(1)
  const working = await apiData<Task>(request, `/tasks/${task.id}`)
  expect(working).toMatchObject({ status: 'running', blocked: null })
  return working
}

/** The answers Seti's message brought the agent, by question, once its reply used them. */
export async function setiAnswers(request: APIRequestContext, taskId: string): Promise<unknown> {
  const reply = await lastReply(request, taskId)
  return reply.startsWith(ANSWERS_REPLY) ? { answers: JSON.parse(reply.slice(ANSWERS_REPLY.length)) as unknown } : null
}

/** Answers each of the agent's open questions with its first option, as the user would. */
export async function answerFirst(request: APIRequestContext, taskId: string): Promise<void> {
  const open = await apiData<Question[]>(request, `/questions?task_id=${taskId}`)
  const items = open.map((question) => ({
    action: 'answer',
    id: question.id,
    selected: question.options.slice(0, 1).map((option) => option.label),
  }))
  const response = await request.post('/api/questions/answers', { data: { items } })
  expect(response.ok(), 'POST /api/questions/answers').toBe(true)
}

/**
 * Keeps the agent's settled questions marked unread_by_agent in the list its transcript reads
 * until the returned call, since the fake Claude Code reads Seti's answers as they join.
 */
export async function holdUnread(page: Page, taskId: string): Promise<() => void> {
  let held = true
  await page.route(new RegExp(`/api/questions\\?task_id=${taskId}&all=true`), async (route) => {
    const response = await fetchFresh(route)
    const body = (await response.json()) as Envelope<Question[]>
    const data = body.data.map((question) =>
      held && question.status !== 'open' ? { ...question, unread_by_agent: true as const } : question,
    )
    await route.fulfill({ response, json: { ...body, data } })
  })
  return () => {
    held = false
  }
}
