import { DEFAULT_PERMISSION_TIMEOUT_MINUTES, describeChange, type PermissionRequest } from '@seti/shared'
import { trackPermissionSettled } from './analytics/requests.js'
import { answerAway, askKey, awayText, type AwayOn } from './away-answers.js'
import { flowHolds, stakesOf } from './flow-stakes.js'
import { answerByRules, waitsFor } from './permission-requests.js'
import { answerForAway } from './question-answers.js'
import { deliverLateDecision, isLateRequest } from './restart-waits.js'
import { changeRequests } from './store/change-requests.js'
import { permissionRequests, timeoutSettings } from './store/permissions.js'
import { questions } from './store/questions.js'
import { refreshBlocked } from './task-blocked.js'

const whatOf = (request: PermissionRequest) =>
  request.summary === '' ? request.tool_name : `${request.tool_name}: ${request.summary}`

/** Whether the request waited no longer than the request timeout, or an hour without one. */
function fresh(request: PermissionRequest, minutes: number): boolean {
  const limit = (minutes === 0 ? DEFAULT_PERMISSION_TIMEOUT_MINUTES : minutes) * 60_000
  return Date.now() - Date.parse(request.created_at) <= limit
}

/** Whether Flow allows a waiting request: a live call, not too old, whose stakes do not hold it. */
const flowAllows = (on: AwayOn, request: PermissionRequest, minutes: number) =>
  on.mode === 'flow' && waitsFor(request.id) && !flowHolds(stakesOf(request.id)) && fresh(request, minutes)

/**
 * Answers one request that waits for the user, as the agent would have been answered had it
 * come now: Flow allows it once, audited before it runs; Hold denies it, and so does Flow for
 * a request a restart left behind, one older than the request timeout, or one Flow holds.
 */
async function settleWaiting(on: AwayOn, request: PermissionRequest, minutes: number): Promise<void> {
  const key = `permission:${(await permissionRequests.hashOf(request.id)) ?? request.id}`
  const what = whatOf(request)
  if (flowAllows(on, request, minutes)) {
    await answerAway(request.task_id, on, { outcome: 'allowed', key, what })
    await answerByRules(request.id, { allow: true }, () => undefined, 'away')
    return
  }
  const ask = { outcome: 'denied', key, what } as const
  const text = awayText(on.message)
  if (waitsFor(request.id)) {
    const answer = { allow: false, message: text, dropped: false } as const
    if ((await answerByRules(request.id, answer, () => undefined, 'away')) !== undefined) {
      await answerAway(request.task_id, on, ask)
    }
    return
  }
  if (isLateRequest(request.id)) {
    const settled = await permissionRequests.settle(request.id, 'denied', text)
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
 * held calls are denied with the away words in Hold and, but for what Flow holds, allowed once in
 * Flow; questions are answered or shelved, changes shelved. No rule changes.
 */
export async function answerWaiting(on: AwayOn): Promise<void> {
  const minutes = (await timeoutSettings.get()).request_timeout_minutes
  for (const request of await permissionRequests.allPending()) {
    await settleWaiting(on, request, minutes)
  }
  await answerQuestions(on)
  await shelveChanges(on)
}
