import type { Question } from '@seti/shared'
import { isAsyncAsk } from './question-calls.js'
import { askedByLine } from './question-subagent.js'
import { questions } from './store/questions.js'
import type { TurnPreface } from './turn-prompt.js'

/** Each open question by its header, with the subagent that asked it where one did. */
async function quoted(taskId: string, open: readonly Question[]): Promise<string> {
  const named = await Promise.all(
    open.map(async (question) => {
      const by = await askedByLine(taskId, question.subagent_id)
      return by === null ? `"${question.header}"` : `"${question.header}" (asked by ${by})`
    }),
  )
  return named.join(', ')
}

/** The agent's own ask_question questions still open for the user. */
const openAsks = async (taskId: string) => (await questions.openList(taskId)).filter(isAsyncAsk)

/**
 * One line at the start of each turn naming the agent's questions still open, so a restarted or
 * compacted session or a move to another runtime does not ask them again. It counts as nothing
 * waiting, so it never starts a turn of its own.
 */
export async function openQuestionsPreface(taskId: string): Promise<TurnPreface | null> {
  const open = await openAsks(taskId)
  if (open.length === 0) {
    return null
  }
  const text =
    `Your questions still wait for the user in Seti: ${await quoted(taskId, open)}. Their answers reach you as a ` +
    'message from Seti; do not ask them again.'
  return { text, count: 0 }
}

/** The compaction instructions with the agent's open questions named, so the summary keeps them. */
export async function compactWithQuestions(taskId: string, instructions: string | null): Promise<string | null> {
  const open = await openAsks(taskId)
  if (open.length === 0) {
    return instructions
  }
  const keep =
    `Keep in the summary that these questions you asked with ask_question still wait for the user: ` +
    `${await quoted(taskId, open)}; their answers come as a message from Seti, so do not ask them again.`
  return instructions === null ? keep : `${instructions}\n\n${keep}`
}
