import { oneLine, plainActionLine, plainThread, stripMarkdown } from '@seti/shared'
import { middleTruncate, noticeText, type NoticeItem } from '@/lib/request-notices'
import type { NoticeTone, ToastNotice } from '@/lib/toast'
import type { AttentionScope } from '@/lib/workspace-scope'

/** Every surface that shows notices: the stack beside a mouse, and a phone's line, bar and count. */
export const NOTICE_SURFACES = '[data-notice-stack], [data-notice-line], [data-notice-bar], [data-notice-chip]'

/** One entry of the notification stack: a request that holds an agent, or any other notice. */
export type StackItem =
  | { type: 'request'; key: string; at: string; item: NoticeItem }
  | { type: 'toast'; key: string; at: string; notice: ToastNotice }

export interface StackInput {
  /** Requests to notify about, already scoped and filtered. */
  wanted: readonly NoticeItem[]
  /** Requests answered from a notification, kept with their outcome after they settled. */
  answered: readonly NoticeItem[]
  toasts: readonly ToastNotice[]
  scope: AttentionScope
  /** Agents on screen now; nothing about them notifies. */
  onScreen: ReadonlySet<string>
}

/** Whether a notice shows here: about no agent, or about one in scope and off screen. */
function toastShows(notice: ToastNotice, scope: AttentionScope, onScreen: ReadonlySet<string>): boolean {
  if (notice.taskId !== null && onScreen.has(notice.taskId)) {
    return false
  }
  return scope.hearsTask(notice.taskId) && scope.hears(notice.workspaceId)
}

/** The last entries get the desktop slots and the phone bar. Prioritize open decisions over
 * every toast, then persistent notices over transients, oldest first within each group. */
export function stackItems({ wanted, answered, toasts, scope, onScreen }: StackInput): StackItem[] {
  const keys = new Set(wanted.map((item) => item.key))
  const requests = [...wanted, ...answered.filter((item) => !keys.has(item.key))].map((item): StackItem => ({
    type: 'request',
    key: item.key,
    at: item.at,
    item,
  }))
  const notices = toasts
    .filter((notice) => toastShows(notice, scope, onScreen))
    .map((notice): StackItem => ({ type: 'toast', key: notice.key, at: notice.at, notice }))
  const settled = new Set(answered.map((item) => item.key))
  const priority = (item: StackItem): number => {
    if (item.type === 'request') {
      return settled.has(item.key) ? 1 : 2
    }
    return item.notice.leavesAt === null ? 1 : 0
  }
  return [...requests, ...notices].toSorted((a, b) => {
    const difference = priority(a) - priority(b)
    return difference === 0 ? a.at.localeCompare(b.at) : difference
  })
}

const TONE_LABELS: Record<NoticeTone, string> = {
  info: 'Notice',
  success: 'Done',
  warning: 'Warning',
  failure: 'Failed',
}

/** The kind a notice's header names. */
export const toastLabel = (notice: ToastNotice): string => notice.label ?? TONE_LABELS[notice.tone]

/** Whether the entry is about an agent in Needs you: a request, or an agent's failure. */
export const needsYouItem = (item: StackItem): boolean =>
  item.type === 'request' || (item.notice.tone === 'failure' && item.notice.taskId !== null)

/** How a phone splits the notices: one bar for what waits, one brief top line for the rest. */
export interface PhoneSplit {
  /** Requests, failures and notices that stay until answered or dismissed, oldest first. */
  waiting: StackItem[]
  /** Notices that leave by themselves, oldest first: one brief top line, the newest. */
  passing: ToastNotice[]
}

/** Sorts the stack for a phone, leaving out notices whose result the screen already shows. */
export function phoneSplit(items: readonly StackItem[]): PhoneSplit {
  const split: PhoneSplit = { waiting: [], passing: [] }
  for (const item of items) {
    if (item.type === 'request' || item.notice.leavesAt === null) {
      split.waiting.push(item)
    } else if (!item.notice.phoneQuiet) {
      split.passing.push(item.notice)
    }
  }
  return split
}

/** The longest request line before its middle is cut. */
const LINE_CHARS = 80
/** The least of a thread's subject worth adding to the line. */
const THREAD_MIN = 12

/**
 * What a request asks in a few words: its plain words, its question, or its summary. A thread's
 * subject comes last and gives way first, so the recipients stay whole.
 */
/** Who asks a question and its prompt as Markdown; null for a request that is no question. */
export function questionLine(item: NoticeItem): { who: string; prompt: string } | null {
  const { notice } = item
  if (notice.kind !== 'question') {
    return null
  }
  const [first] = notice.questions
  const server = first?.server ?? null
  const who = server === null ? `${item.agent} asks` : `The ${server} server asks ${item.agent}`
  return { who, prompt: first?.prompt ?? '' }
}

function requestLine(item: NoticeItem): string {
  const { notice } = item
  const question = questionLine(item)
  if (question !== null) {
    return `${question.who}: ${oneLine(stripMarkdown(question.prompt))}`
  }
  const plain = notice.kind === 'permission' ? notice.request.plain : null
  const said = plain === null ? noticeText(notice) : plain.actions.map(plainActionLine).join('; ')
  const room = LINE_CHARS - said.length - ' in ""'.length
  const thread = room >= THREAD_MIN ? plainThread(plain, room) : ''
  const line = thread === '' ? middleTruncate(said, LINE_CHARS) : said + thread
  return `${item.agent}: ${line}`
}

/** What a notice says in words, as Markdown: its title, or its line where the title is not text. */
export const toastText = (notice: ToastNotice): string =>
  typeof notice.title === 'string' ? notice.title : (notice.line ?? toastLabel(notice))

/** The one line of plain words a phone's bar says for an entry. */
export function entryLine(item: StackItem): string {
  if (item.type === 'request') {
    return requestLine(item.item)
  }
  const { notice } = item
  const what = oneLine(stripMarkdown(toastText(notice)))
  return notice.source === null ? what : `${notice.source}: ${what}`
}
