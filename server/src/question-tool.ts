import { randomUUID } from 'node:crypto'
import type { AskQuestionInput, Task } from '@seti/shared'
import { refuseArchived } from './archive-guard.js'
import { askQuestions } from './questions.js'
import { ToolRefusal } from './seti-tools/tool.js'

/** Seti's own tool for asking the user, which agents on every runtime get. */
export const QUESTION_TOOL = 'ask_question'

const DROPPED =
  'Your questions were dropped before the user answered, as your turn was stopped or Seti restarted. ' +
  'Ask again with ask_question if you still need the answers.'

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
 * Records an agent's ask_question call as the same question group a native question makes, and
 * holds the call until the user or the EA settles it. The call gets each question's answer by
 * its text: the picked labels and any words of the user's own.
 */
export async function askThroughSeti(task: Task, input: AskQuestionInput, signal?: AbortSignal, callId?: string) {
  refuseArchived(task)
  const wait = signal ?? new AbortController().signal
  const id = `${QUESTION_TOOL}:${callId ?? randomUUID()}`
  const options = { signal: wait, toolUseID: id, requestId: id, suggestions: [] }
  const result = await askQuestions(task.id, recorded(input), options, wait)
  if (result.behavior !== 'allow') {
    throw new ToolRefusal(result.interrupt === true ? DROPPED : result.message)
  }
  return { answers: result.updatedInput?.answers ?? {} }
}
