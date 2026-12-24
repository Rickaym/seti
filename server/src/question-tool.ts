import { randomUUID } from 'node:crypto'
import type { AskQuestionInput, Task } from '@seti/shared'
import { refuseArchived } from './archive-guard.js'
import { askAsync } from './question-asks.js'

/** Seti's own tool for asking the user, which agents on every runtime get. */
export const QUESTION_TOOL = 'ask_question'

/** The questions as Claude Code's AskUserQuestion holds them, the shape Seti records. */
const recorded = (input: AskQuestionInput) => ({
  questions: input.questions.map((one) => ({
    question: one.question,
    header: one.header,
    multiSelect: one.multiSelect,
    options: one.options.map((option) => ({ label: option.label, description: option.description ?? '' })),
  })),
})

/**
 * Records an agent's ask_question call as the same question group a native question makes and
 * returns at once; the answers reach the agent later as Seti's update, in its running turn or in
 * a new one. The group carries the runtime's call id, so the transcript shows it at the call.
 */
export async function askThroughSeti(task: Task, input: AskQuestionInput, callId?: string): Promise<string> {
  refuseArchived(task)
  return askAsync(task, recorded(input), callId ?? randomUUID())
}
