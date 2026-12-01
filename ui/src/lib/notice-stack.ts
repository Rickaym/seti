import { REQUEST_ASK_LABELS } from '@seti/shared'
import type { NoticeItem } from '@/lib/request-notices'
import { noticeAsk } from '@/lib/request-weight'
import type { NoticeTone, ToastNotice } from '@/lib/toast'
import type { AttentionScope } from '@/lib/workspace-scope'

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

/** Everything the stack holds now, oldest first, so the newest sits at the bottom. */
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
  return [...requests, ...notices].toSorted((a, b) => a.at.localeCompare(b.at))
}

const TONE_LABELS: Record<NoticeTone, string> = {
  info: 'Notice',
  success: 'Done',
  warning: 'Warning',
  failure: 'Failed',
}

/** The kind a notice's header names. */
export const toastLabel = (notice: ToastNotice): string => notice.label ?? TONE_LABELS[notice.tone]

/** What the live region says when an entry arrives. */
export function announce(item: StackItem): string {
  if (item.type === 'request') {
    return `${REQUEST_ASK_LABELS[noticeAsk(item.item.notice)]} from ${item.item.agent}`
  }
  const { title } = item.notice
  const label = toastLabel(item.notice)
  return typeof title === 'string' ? `${label}: ${title}` : label
}

/** Whether the entry is about an agent in Needs you: a request, or an agent's failure. */
export const needsYouItem = (item: StackItem): boolean =>
  item.type === 'request' || (item.notice.tone === 'failure' && item.notice.taskId !== null)
