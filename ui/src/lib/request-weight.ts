import {
  changeAsk,
  isPlanRequest,
  type HeldShare,
  type ListedChange,
  type PermissionRequest,
  type Question,
  type RequestAsk,
} from '@seti/shared'

/** One request as a notification shows it: a tool call, questions, an access change, a held share. */
export type RequestNotice =
  | { kind: 'permission'; request: PermissionRequest }
  | { kind: 'question'; questions: readonly Question[] }
  | { kind: 'change'; request: ListedChange }
  | { kind: 'share'; share: HeldShare }

/**
 * What a notification may answer on the spot. A light request gets its real actions; a serious
 * one, which changes what an agent can reach, handles a secret, writes outward or asks several
 * things at once, gets only Open. A single question's options show as buttons up to three and
 * in a menu past that; one without options takes a one-line answer.
 */
export type QuickAnswers =
  | { weight: 'serious' }
  | { weight: 'light'; kind: 'permission'; always: boolean }
  | { weight: 'light'; kind: 'question'; options: readonly string[]; menu: boolean }
  | { weight: 'light'; kind: 'text' }

/** The most options a question shows as buttons; more go in a menu. */
const QUICK_OPTIONS_MAX = 3

const SERIOUS: QuickAnswers = { weight: 'serious' }

/** Tools whose call changes the agent's permission mode. */
const MODE_TOOLS = new Set(['ExitPlanMode', 'EnterPlanMode'])

/**
 * A request Seti put in plain words takes Yes and No when Seti found it quick, even a write
 * outward; one it did not (a forced push, a merge whose checks fail) gets only Open, as does a
 * write Seti could not put in plain words. A mode change, a review, the user's own Ask rule or a
 * path outside the agent always gets only Open.
 */
function permissionAnswers(request: PermissionRequest): QuickAnswers {
  const changesMode = isPlanRequest(request) || MODE_TOOLS.has(request.tool_name)
  const held = request.caution === 'ask_rule' || request.caution === 'folder'
  if (changesMode || request.kind === 'review' || held) {
    return SERIOUS
  }
  const quick = request.plain === null ? request.caution === null : request.plain.quick
  if (!quick) {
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
  if (options.length === 0) {
    return { weight: 'light', kind: 'text' }
  }
  const labels = options.map((option) => option.label)
  return { weight: 'light', kind: 'question', options: labels, menu: labels.length > QUICK_OPTIONS_MAX }
}

/** Decides, for every request kind in one place, which actions its notification offers. */
export function quickAnswers(notice: RequestNotice): QuickAnswers {
  switch (notice.kind) {
    case 'permission':
      return permissionAnswers(notice.request)
    case 'question':
      return questionAnswers(notice.questions)
    case 'change':
    case 'share':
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
    case 'share':
      return 'share'
  }
}
