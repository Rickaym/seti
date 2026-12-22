import { describeChange, type PermissionRequest } from '@seti/shared'
import { trackPermissionSettled } from './analytics/requests.js'
import { answerAway, askKey, awayText, FLOW_ALLOWED_TEXT, type AwayOn } from './away-answers.js'
import { answerByRules, waitsFor, type UserAnswer } from './permission-requests.js'
import { answerForAway } from './question-answers.js'
import { deliverLateDecision, isLateRequest } from './restart-waits.js'
import { changeRequests } from './store/change-requests.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'
import { refreshBlocked } from './task-blocked.js'

const whatOf = (request: PermissionRequest) =>
  request.summary === '' ? request.tool_name : `${request.tool_name}: ${request.summary}`

/**
 * Answers one request that waits for the user, as the agent would have been answered had it come
 * now: Flow allows it once, Hold denies it.
 */
async function settleWaiting(on: AwayOn, request: PermissionRequest): Promise<void> {
  const key = `permission:${(await permissionRequests.hashOf(request.id)) ?? request.id}`
  const allow = on.mode === 'flow'
  const ask = { outcome: allow ? 'allowed' : 'denied', key, what: whatOf(request) } as const
  const text = awayText(on.message)
  if (waitsFor(request.id)) {
    const answer: UserAnswer = allow ? { allow: true } : { allow: false, message: text, dropped: false }
    const note = allow ? FLOW_ALLOWED_TEXT : undefined
    const settled = await answerByRules(request.id, answer, () => undefined, note)
    if (settled !== undefined) {
      await answerAway(request.task_id, on, ask)
    }
    return
  }
  if (isLateRequest(request.id)) {
    const settled = await permissionRequests.settle(request.id, ask.outcome, allow ? null : text)
    if (settled !== undefined) {
      trackPermissionSettled(settled)
      await answerAway(request.task_id, on, ask)
      await deliverLateDecision(settled)
    }
  }
}

/** Answers the agents' questions that wait: their own get the away words, the rest are shelved. */
async function answerQuestions(on: AwayOn): Promise<void> {
  const settled = await answerForAway(await questions.openList(), awayText(on.message))
  for (const question of settled) {
    const shelved = question.kind === 'secret' || question.server !== null
    const what = question.kind === 'secret' ? `The secret ${question.header}` : question.header
    const key = askKey(shelved ? 'shelved_question' : 'question', question.id)
    await answerAway(question.task_id, on, { outcome: shelved ? 'shelved' : 'answered', key, what })
  }
}

/** Shelves the changes that wait: they stay in Requests, out of Needs you, until the user is back. */
async function shelveChanges(on: AwayOn): Promise<void> {
  const pending = await changeRequests.allPending(new Date().toISOString())
  for (const request of pending) {
    const what = describeChange(request.change, request.existing)
    await answerAway(request.task_id, on, { outcome: 'shelved', key: `change:${request.id}`, what, waits: true })
  }
  for (const taskId of new Set(pending.map((request) => request.task_id))) {
    await refreshBlocked(taskId)
  }
}

/**
 * Answers what already waits for the user as Away turns on, as it answers what comes later:
 * held calls are denied with the away words in Hold and allowed once in Flow, questions answered
 * or shelved, changes shelved. No rule changes.
 */
export async function answerWaiting(on: AwayOn): Promise<void> {
  for (const request of await permissionRequests.allPending()) {
    await settleWaiting(on, request)
  }
  await answerQuestions(on)
  await shelveChanges(on)
}
