import { describeChange, type PermissionRequest } from '@seti/shared'
import { trackPermissionSettled } from './analytics/requests.js'
import { answerAway, askKey, awayText, type AwayOn } from './away-answers.js'
import { answerByRules, waitsFor } from './permission-requests.js'
import { shelveForAway } from './question-answers.js'
import { deliverLateDecision, isLateRequest } from './restart-waits.js'
import { changeRequests } from './store/change-requests.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'
import { refreshBlocked } from './task-blocked.js'

const whatOf = (request: PermissionRequest) =>
  request.summary === '' ? request.tool_name : `${request.tool_name}: ${request.summary}`

/** Denies one request that waits for the user, as the agent would have been told had it come now. */
async function denyWaiting(on: AwayOn, request: PermissionRequest): Promise<void> {
  const key = `permission:${(await permissionRequests.hashOf(request.id)) ?? request.id}`
  const ask = { outcome: 'denied', key, what: whatOf(request) } as const
  if (waitsFor(request.id)) {
    const text = awayText(on.message, 0, on.mode)
    const settled = await answerByRules(request.id, { allow: false, message: text, dropped: false }, () => undefined)
    if (settled !== undefined) {
      await answerAway(request.task_id, on, ask)
    }
    return
  }
  if (isLateRequest(request.id)) {
    const settled = await permissionRequests.settle(request.id, 'denied', awayText(on.message, 0, on.mode))
    if (settled !== undefined) {
      trackPermissionSettled(settled)
      await answerAway(request.task_id, on, ask)
      await deliverLateDecision(settled)
    }
  }
}

/** Shelves the questions that cannot outlive their call; the agents' own stay open for the user. */
async function shelveQuestions(on: AwayOn): Promise<void> {
  const settled = await shelveForAway(await questions.openList(), awayText(on.message, 0, on.mode))
  for (const question of settled) {
    const what = question.kind === 'secret' ? `The secret ${question.header}` : question.header
    await answerAway(question.task_id, on, { outcome: 'shelved', key: askKey('shelved_question', question.id), what })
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
 * held calls are denied with the away words, questions that cannot outlive their call and changes
 * shelved; the agents' own questions stay open. Nothing is allowed and no rule changes.
 */
export async function answerWaiting(on: AwayOn): Promise<void> {
  for (const request of await permissionRequests.allPending()) {
    await denyWaiting(on, request)
  }
  await shelveQuestions(on)
  await shelveChanges(on)
}
