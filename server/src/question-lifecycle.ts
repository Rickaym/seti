import type { Question } from '@seti/shared'
import { inBackground } from './background.js'
import { handAnswers, retryAnswers, takeBackUnreadHandOver } from './inputs.js'
import { resendRewoundAnswers } from './question-delivery.js'
import { openQuestionsPreface } from './question-reminders.js'
import { expireGroup } from './questions.js'
import { onSessionOpen } from './session-hooks.js'
import { onTurnEnd } from './session-ingest.js'
import { questions } from './store/questions.js'
import { onAnyTaskEvent } from './task-events.js'
import { outsideLane } from './task-lane.js'
import { registerTurnPreface } from './turn-prompt.js'

async function expireGroups(open: readonly Question[], reason: string): Promise<void> {
  for (const groupId of new Set(open.map((question) => question.group_id))) {
    await expireGroup(groupId, reason)
  }
}

/**
 * After a rewind of the conversation: the open questions asked in the part it takes back expire,
 * and answers the agent read in that part to questions asked before it go to the agent again.
 */
export async function afterRewind(taskId: string, rewindId: number): Promise<void> {
  await expireGroups(await questions.openRewound(taskId), 'the conversation was rewound to before it')
  if (await resendRewoundAnswers(taskId, rewindId)) {
    await handAnswers(taskId, 'user')
  }
}

const retryLater = (taskId: string) => {
  inBackground(`questions: task ${taskId}`, async () => outsideLane(async () => retryAnswers(taskId)))
}

/**
 * Names the agent's open questions at the start of each turn, and expires them when the agent is
 * archived, since no turn of it will take their answers. A stop, a session restart and a move to
 * another runtime leave them open. Answers a hand-over could not take to the agent go again when
 * its session opens or a turn of it ends idle; any turn reads them too.
 */
export function watchQuestionLifecycle(): void {
  registerTurnPreface(openQuestionsPreface)
  onSessionOpen(retryLater)
  onTurnEnd(async (taskId, status) => {
    if (status === 'idle') {
      retryLater(taskId)
    } else if (status === 'error') {
      await takeBackUnreadHandOver(taskId)
    }
  })
  onAnyTaskEvent((taskId, event) => {
    if (event.type === 'archived' && event.archived) {
      inBackground(`questions: task ${taskId}`, async () =>
        expireGroups(await questions.openList(taskId), 'the agent was archived'),
      )
    }
  })
}
