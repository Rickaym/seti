import type {
  ChangeRequest,
  PermissionRequest,
  PermissionRequestKind,
  Question,
  QuestionKind,
  RequestClass,
  RequestOutcome,
} from '@seti/shared'
import { track } from './track.js'

const waitMs = (from: string, to: string | null) =>
  Math.max(0, Date.parse(to ?? new Date().toISOString()) - Date.parse(from))

const permissionClass = (kind: PermissionRequestKind): RequestClass => `permission_${kind}`

const questionClass = (question: Question): RequestClass => `question_${question.kind}`

const changeClass = (request: ChangeRequest): RequestClass => `change_${request.change.kind}`

/** Work no request started, as a runtime's own ask, comes from an agent. */
const ASKED = { outside: 'agent' } as const

/** A permission request now waits on the user. */
export function trackPermissionAsked(request: PermissionRequest): void {
  track('request_asked', { kind: permissionClass(request.kind) }, ASKED)
}

const permissionOutcome = (request: PermissionRequest): RequestOutcome | null => {
  if (request.timed_out) {
    return 'timed_out'
  }
  return request.state === 'pending' ? null : request.state
}

/** A permission request was decided, where the decision was made: once per request. */
export function trackPermissionSettled(request: PermissionRequest): void {
  const outcome = permissionOutcome(request)
  if (outcome !== null) {
    const wait_ms = waitMs(request.created_at, request.decided_at)
    track('request_settled', { kind: permissionClass(request.kind), outcome, wait_ms })
  }
}

export function trackQuestionsAsked(questions: readonly Question[]): void {
  for (const question of questions) {
    track('request_asked', { kind: questionClass(question) }, ASKED)
  }
}

/** An ask_question that repeated questions the agent already had open, so Seti recorded nothing. */
export function trackQuestionRepeated(kind: QuestionKind): void {
  track('request_asked', { kind: `question_${kind}`, repeat: true }, ASKED)
}

/** How the asking agent stood when an ask_question was settled: working, or idle since soon after. */
export interface AskerState {
  agent_running: boolean
  ended_turn_soon: boolean
}

export function trackQuestionSettled(question: Question, outcome: RequestOutcome, asker?: AskerState): void {
  const wait_ms = waitMs(question.created_at, question.settled_at)
  track('request_settled', { kind: questionClass(question), outcome, wait_ms, ...asker })
}

export function trackChangeAsked(request: ChangeRequest): void {
  track('request_asked', { kind: changeClass(request) }, ASKED)
}

export function trackChangeSettled(request: ChangeRequest, outcome: RequestOutcome): void {
  track('request_settled', {
    kind: changeClass(request),
    outcome,
    wait_ms: waitMs(request.created_at, request.answered_at),
  })
}
