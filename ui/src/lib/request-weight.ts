import {
  changeAsk,
  isPlanRequest,
  type ListedChange,
  type PermissionRequest,
  type Question,
  type RequestAsk,
} from '@seti/shared'

/** One request as a notification shows it: a tool call, a call's questions, or an access change. */
export type RequestNotice =
  | { kind: 'permission'; request: PermissionRequest }
  | { kind: 'question'; questions: readonly Question[] }
  | { kind: 'change'; request: ListedChange }

/**
 * What a notification may answer on the spot. A light request gets its real actions; a serious
 * one, which changes what an agent can reach, handles a secret, writes outward or wants the
 * user's own words, gets only Open.
 */
export type QuickAnswers =
  | { weight: 'serious' }
  | { weight: 'light'; kind: 'permission'; always: boolean }
  | { weight: 'light'; kind: 'question'; options: readonly string[] }

/** The most options a question may have and still be answered from its notification. */
export const QUICK_OPTIONS_MAX = 3

const SERIOUS: QuickAnswers = { weight: 'serious' }

/** Tools whose call changes the agent's permission mode. */
const MODE_TOOLS = new Set(['ExitPlanMode', 'EnterPlanMode'])

function permissionAnswers(request: PermissionRequest): QuickAnswers {
  const changesMode = isPlanRequest(request) || MODE_TOOLS.has(request.tool_name)
  if (changesMode || request.kind === 'review' || request.reach !== null) {
    return SERIOUS
  }
  const always = request.kind === 'repeat' || request.suggestions.length > 0
  return { weight: 'light', kind: 'permission', always }
}

function questionAnswers(questions: readonly Question[]): QuickAnswers {
  const [question, ...more] = questions
  if (question === undefined || more.length > 0 || question.kind === 'secret' || question.multi) {
    return SERIOUS
  }
  const { options } = question
  if (options.length === 0 || options.length > QUICK_OPTIONS_MAX) {
    return SERIOUS
  }
  return { weight: 'light', kind: 'question', options: options.map((option) => option.label) }
}

/** Decides, for every request kind in one place, which actions its notification offers. */
export function quickAnswers(notice: RequestNotice): QuickAnswers {
  switch (notice.kind) {
    case 'permission':
      return permissionAnswers(notice.request)
    case 'question':
      return questionAnswers(notice.questions)
    case 'change':
      return SERIOUS
  }
}

/** What the request wants, as the shared label names it. */
export function noticeAsk(notice: RequestNotice): RequestAsk {
  switch (notice.kind) {
    case 'permission':
      return 'permission'
    case 'question':
      return notice.questions.some((question) => question.kind === 'secret') ? 'secret' : 'question'
    case 'change':
      return changeAsk(notice.request)
  }
}
