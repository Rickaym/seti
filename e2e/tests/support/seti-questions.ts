import type { APIRequestContext } from '@playwright/test'
import type { Task } from '@seti/shared'
import { setiPrompt } from './fake-claude.js'
import { askingAgent, lastToolResult } from './questions.js'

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

/** Starts an agent that asks through Seti's ask_question and waits until it holds the agent. */
export const setiAsker = async (request: APIRequestContext, name: string, both = false): Promise<Task> =>
  askingAgent(request, name, setiPrompt('ask_question', { questions: both ? [SHIP, CHECKS] : [SHIP] }))

/** What the agent's ask_question call returned, once it did. */
export async function setiAnswers(request: APIRequestContext, taskId: string): Promise<unknown> {
  const text = await lastToolResult(request, taskId)
  return text === '' ? null : (JSON.parse(text) as unknown)
}
