import {
  isAsyncAsk,
  changeTitle,
  cutAfter,
  cutBefore,
  isPlanRequest,
  type PendingRequests,
  type Question,
} from '@seti/shared'
import { createDismissals } from '@/lib/dismissals'
import type { RequestNotice } from '@/lib/request-weight'
import { toolLabel } from '@/lib/tool-label'

/** One pending request as its notification shows it. */
export interface NoticeItem {
  key: string
  taskId: string
  agent: string
  at: string
  notice: RequestNotice
  /** The cards that show the request; one seen in view counts as the notification seen. */
  cards: readonly string[]
}

/** The most notifications shown at once; the rest are counted in a "+N more" line. */
export const NOTICES_SHOWN = 3

/** The longest summary, two lines of a notification, before its middle is cut. */
const SUMMARY_MAX = 80

export const permissionCardKey = (id: string) => `permission:${id}`
export const changeCardKey = (id: string) => `change:${id}`
export const questionCardKey = (id: string) => `question:${id}`
const shareCardKey = (id: string) => `share:${id}`

/** Notifications this browser dismissed and request cards it showed in view, kept for good. */
export const noticeDismissals = createDismissals('seti.requests.dismissed')

function questionGroups(questions: readonly Question[]): Question[][] {
  const groups = new Map<string, Question[]>()
  for (const question of questions) {
    groups.set(question.group_id, [...(groups.get(question.group_id) ?? []), question])
  }
  return [...groups.values()].map((group) => group.toSorted((a, b) => a.position - b.position))
}

/** One notification per tool call, access change, question call and held share. */
export function noticeItems(pending: PendingRequests): NoticeItem[] {
  const permissions = pending.permissions.map((request) => ({
    key: permissionCardKey(request.id),
    taskId: request.task_id,
    agent: request.task_title,
    at: request.created_at,
    notice: { kind: 'permission' as const, request },
    cards: [permissionCardKey(request.id)],
  }))
  const changes = pending.access.map((request) => ({
    key: changeCardKey(request.id),
    taskId: request.task_id,
    agent: request.task_title,
    at: request.created_at,
    notice: { kind: 'change' as const, request },
    cards: [changeCardKey(request.id)],
  }))
  const questions = questionGroups(pending.questions).flatMap(([first, ...rest]) =>
    first === undefined
      ? []
      : [
          {
            key: `questions:${first.group_id}`,
            taskId: first.task_id,
            agent: first.task_title,
            at: first.created_at,
            notice: { kind: 'question' as const, questions: [first, ...rest] },
            cards: [first, ...rest].map((question) => questionCardKey(question.id)),
          },
        ],
  )
  const shares = pending.shares.map((share) => ({
    key: `${shareCardKey(share.id)}:${share.held.at}`,
    taskId: share.task_id,
    agent: share.task_title,
    at: share.held.at,
    notice: { kind: 'share' as const, share },
    cards: [shareCardKey(share.id)],
  }))
  return [...permissions, ...changes, ...questions, ...shares]
}

export interface NoticeFilter {
  /** Requests older than this were there before this browser watched, and stay in Needs you. */
  since: string
  dismissed: ReadonlySet<string>
  /** Agents on screen now, whose own cards show their requests; a held share has no such card. */
  shown: ReadonlySet<string>
  /** Whether this device hears about the agent: its workspace, and notifications not muted. */
  hears: (taskId: string) => boolean
  working?: (taskId: string) => boolean
}

/** The requests to notify about, oldest first. */
export function wantedNotices(items: readonly NoticeItem[], filter: NoticeFilter): NoticeItem[] {
  const since = Date.parse(filter.since)
  return items
    .filter(
      (item) =>
        Date.parse(item.at) > since &&
        (item.notice.kind === 'share' || !filter.shown.has(item.taskId)) &&
        !(
          item.notice.kind === 'question' &&
          item.notice.questions.every(isAsyncAsk) &&
          filter.working?.(item.taskId) === true
        ) &&
        !filter.dismissed.has(item.key) &&
        !item.cards.some((card) => filter.dismissed.has(card)) &&
        filter.hears(item.taskId),
    )
    .toSorted((a, b) => a.at.localeCompare(b.at))
}

/** The text with its middle cut to fit `max` characters, so both its start and end stay. */
export function middleTruncate(text: string, max: number = SUMMARY_MAX): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) {
    return line
  }
  const head = cutBefore(line, Math.ceil((max - 1) / 2))
  return `${line.slice(0, head)}\u2026${line.slice(cutAfter(line, line.length - (max - 1 - head)))}`
}

/** What the request asks, in one line, before truncation. */
export function noticeText(notice: RequestNotice): string {
  switch (notice.kind) {
    case 'permission': {
      const { request } = notice
      if (isPlanRequest(request)) {
        return 'Approve the plan'
      }
      return request.summary === ''
        ? toolLabel(request.tool_name)
        : `${toolLabel(request.tool_name)}: ${request.summary}`
    }
    case 'question': {
      const [first] = notice.questions
      const more = notice.questions.length - 1
      const prompt = first?.prompt ?? ''
      return more > 0 ? `${prompt} (+${String(more)} more)` : prompt
    }
    case 'change':
      return changeTitle(notice.request)
    case 'share':
      return `${notice.share.name} changed and was not published: ${notice.share.held.reason}`
  }
}
