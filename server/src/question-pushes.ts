import { failed, type Task } from '@seti/shared'
import { tasks } from './db.js'
import { acknowledgeQuestions } from './decision-push.js'
import { isAsyncAsk } from './question-calls.js'
import { questions } from './store/questions.js'
import { restartCuts } from './store/restart.js'
import { isQuestionLine, reasonGroupsOf, refreshBlocked } from './task-blocked.js'

/** Question groups a needs-you push already named, oldest first. */
const pushed = new Set<string>()
const PUSHED_KEPT = 1000

function markPushed(groupId: string): void {
  pushed.delete(groupId)
  pushed.add(groupId)
  for (const old of pushed) {
    if (pushed.size <= PUSHED_KEPT) {
      break
    }
    pushed.delete(old)
  }
}

/**
 * Startup: the question groups behind a reason line the run before left count as pushed, since
 * that run told the user about them. An idle agent's line came from all its open groups; a
 * running one's only from groups a call waited on, so an ask_question it asked while it worked
 * on, which no push named yet, still pushes once its turn ends idle on it.
 */
export async function noteToldAtStart(): Promise<void> {
  for (const id of await restartCuts.blockedIds()) {
    const task = await tasks.get(id)
    if (task === undefined || !isQuestionLine(task.blocked)) {
      continue
    }
    const open = await questions.openList(id)
    for (const question of task.status === 'running' ? open.filter((q) => !isAsyncAsk(q)) : open) {
      markPushed(question.group_id)
    }
  }
}

/**
 * The user stopped the agent from Seti, so they are at the screen and know it waits: its open
 * questions count as told, and the stop pushes nothing about them.
 */
export async function noteToldOnStop(taskId: string): Promise<void> {
  const groups = new Set((await questions.openList(taskId)).map((question) => question.group_id))
  for (const group of groups) {
    markPushed(group)
  }
  await acknowledgeQuestions(groups)
}

/**
 * Whether a needs-you push about the agent's reason line is news. A line from open questions is
 * news only while one of its groups was never pushed, so each group pushes once, when the agent
 * enters Needs you for it; marks its groups pushed. A failed turn is news of its own.
 */
export async function reasonIsNews(task: Pick<Task, 'id' | 'blocked' | 'status'>): Promise<boolean> {
  if (task.blocked === null || failed(task.status)) {
    return true
  }
  if (reasonGroupsOf(task.id) === undefined) {
    await refreshBlocked(task.id)
  }
  const groups = reasonGroupsOf(task.id) ?? []
  const fresh = groups.some((group) => !pushed.has(group.id))
  for (const group of groups) {
    markPushed(group.id)
  }
  return groups.length === 0 || fresh
}

/** Forgets what this run pushed, as a restart does. */
export function restartQuestionPushes(): void {
  pushed.clear()
}
