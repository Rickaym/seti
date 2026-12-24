import type { Question } from '@seti/shared'
import { inBackground } from './background.js'
import { isAsyncAsk } from './question-calls.js'
import { expireGroup } from './questions.js'
import { questions } from './store/questions.js'
import { onAnyTaskEvent } from './task-events.js'
import { registerTurnPreface, type TurnPreface } from './turn-prompt.js'

async function expireGroups(open: readonly Question[], reason: string): Promise<void> {
  for (const groupId of new Set(open.map((question) => question.group_id))) {
    await expireGroup(groupId, reason)
  }
}

/** Expires the open questions asked in the part of the conversation a rewind takes back. */
export async function expireRewound(taskId: string): Promise<void> {
  await expireGroups(await questions.openRewound(taskId), 'the conversation was rewound to before it')
}

const quoted = (open: readonly Question[]) => open.map((question) => `"${question.header}"`).join(', ')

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
    `Your questions still wait for the user in Seti: ${quoted(open)}. Their answers reach you as a ` +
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
    `${quoted(open)}; their answers come as a message from Seti, so do not ask them again.`
  return instructions === null ? keep : `${instructions}\n\n${keep}`
}

/**
 * Names the agent's open questions at the start of each turn, and expires them when the agent is
 * archived, since no turn of it will take their answers. A stop, a session restart and a move to
 * another runtime leave them open.
 */
export function watchQuestionLifecycle(): void {
  registerTurnPreface(openQuestionsPreface)
  onAnyTaskEvent((taskId, event) => {
    if (event.type === 'archived' && event.archived) {
      inBackground(`questions: task ${taskId}`, async () =>
        expireGroups(await questions.openList(taskId), 'the agent was archived'),
      )
    }
  })
}
