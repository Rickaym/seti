import type { TaskStatus } from '@seti/shared'
import { RefreshCw, RotateCcw, SquareArrowOutUpRight, type LucideIcon } from 'lucide-react'
import type { ToastAction } from '@/lib/toast'

/** A one-step action a notice can carry; each reuses the handler its own screen uses. */
export type NoticeActionId = 'retry' | 'open' | 'reload'

/** What a notice is about, as far as its buttons go; requests are decided by `quickAnswers`. */
export type NoticeSubject = { kind: 'failed'; status: TaskStatus } | { kind: 'finished' } | { kind: 'update' }

/** Statuses whose last turn can be sent again, as the agent's failure card offers. */
const RETRIES = new Set<TaskStatus>(['error', 'interrupted'])

/** The buttons each kind of notice carries, in the order they show; the last is the main one. */
export function noticeActions(subject: NoticeSubject): NoticeActionId[] {
  switch (subject.kind) {
    case 'failed':
      return RETRIES.has(subject.status) ? ['open', 'retry'] : ['open']
    case 'finished':
      return ['open']
    case 'update':
      return ['reload']
  }
}

/** Whether a button waits for its notice to stand still: Retry does; Open and Reload do not. */
export const arms = (id: NoticeActionId): boolean => id === 'retry'

const LOOKS: Record<NoticeActionId, { label: string; icon: LucideIcon }> = {
  retry: { label: 'Retry', icon: RotateCcw },
  open: { label: 'Open', icon: SquareArrowOutUpRight },
  reload: { label: 'Reload', icon: RefreshCw },
}

/** The notice's buttons, each wired to the handler its subject already has. */
export function toastActions(
  subject: NoticeSubject,
  handlers: Partial<Record<NoticeActionId, () => void>>,
): ToastAction[] {
  return noticeActions(subject).flatMap((id) => {
    const onClick = handlers[id]
    return onClick === undefined ? [] : [{ ...LOOKS[id], arms: arms(id), onClick }]
  })
}
