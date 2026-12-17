import type {
  ChangeRequest,
  PermissionRequest,
  PermissionRequestKind,
  Question,
  RequestClass,
  RequestOutcome,
  TaskEvent,
} from '@seti/shared'
import { track } from './track.js'

/** Settled permission requests already counted; the views see each one announced more than once. */
const SEEN_MAX = 500
const settledSeen = new Set<string>()

const waitMs = (from: string, to: string | null) =>
  Math.max(0, Date.parse(to ?? new Date().toISOString()) - Date.parse(from))

const permissionClass = (kind: PermissionRequestKind): RequestClass => `permission_${kind}`

const questionClass = (question: Question): RequestClass => `question_${question.kind}`

const changeClass = (request: ChangeRequest): RequestClass => `change_${request.change.kind}`

/** A permission request now waits on the user; the agent asked it. */
export function trackPermissionAsked(request: PermissionRequest): void {
  track('request_asked', { kind: permissionClass(request.kind) }, { actor: 'agent' })
}

function permissionOutcome(request: PermissionRequest): RequestOutcome | null {
  if (request.timed_out) {
    return 'timed_out'
  }
  return request.state === 'pending' ? null : request.state
}

/** Counts a permission request once it is settled, from the event its views read. */
export function trackPermissionEvent(_taskId: string, event: TaskEvent): void {
  if (event.type !== 'permission' || settledSeen.has(event.request.id)) {
    return
  }
  const outcome = permissionOutcome(event.request)
  if (outcome === null) {
    return
  }
  settledSeen.add(event.request.id)
  if (settledSeen.size > SEEN_MAX) {
    settledSeen.delete(settledSeen.values().next().value ?? '')
  }
  const kind = permissionClass(event.request.kind)
  track('request_settled', { kind, outcome, wait_ms: waitMs(event.request.created_at, event.request.decided_at) })
}

export function trackQuestionsAsked(questions: readonly Question[]): void {
  for (const question of questions) {
    track('request_asked', { kind: questionClass(question) }, { actor: 'agent' })
  }
}

export function trackQuestionSettled(question: Question, outcome: RequestOutcome): void {
  const wait_ms = waitMs(question.created_at, question.settled_at)
  track('request_settled', { kind: questionClass(question), outcome, wait_ms })
}

export function trackChangeAsked(request: ChangeRequest): void {
  track('request_asked', { kind: changeClass(request) }, { actor: 'agent' })
}

export function trackChangeSettled(request: ChangeRequest, outcome: RequestOutcome): void {
  track('request_settled', {
    kind: changeClass(request),
    outcome,
    wait_ms: waitMs(request.created_at, request.answered_at),
  })
}
