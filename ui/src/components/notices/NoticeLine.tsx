import { CircleX, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ARMING, NOTICE_BUTTON } from '@/components/notices/NoticeCard'
import { TONE_ICONS } from '@/components/notices/ToastNoticeCard'
import { Button } from '@/components/ui/button'
import { useArming } from '@/hooks/useArming'
import type { StackItem } from '@/lib/notice-stack'
import { Z_NOTICES } from '@/lib/stacking'
import { settleToast, type ToastNotice } from '@/lib/toast'
import { cn } from '@/lib/utils'

/** How long a passing notice without a button shows on a phone. */
export const LINE_MS = 2500

/** Under the app header, inset like the content, clear of the notch. */
const FRAME =
  'fixed top-[calc(3.25rem+env(safe-area-inset-top))] right-[calc(1rem+env(safe-area-inset-right))] left-[calc(1rem+env(safe-area-inset-left))] flex h-11 items-center gap-2 border border-border bg-popover pl-3 text-sm text-popover-foreground shadow-md typing:hidden motion-safe:animate-in motion-safe:fade-in-0'

const text = (notice: ToastNotice): string =>
  typeof notice.title === 'string' ? notice.title : (notice.label ?? 'Notice')

/**
 * The newest passing notice; an older one still showing leaves for it and counts toward its
 * "+N". One without a button leaves after `LINE_MS`; one with a button keeps its own time.
 */
function useNewest(passing: readonly ToastNotice[]) {
  const newest = passing.at(-1)
  const key = newest?.key ?? null
  const [run, setRun] = useState<{ key: string | null; replaced: number }>({ key: null, replaced: 0 })
  if (run.key !== key) {
    setRun({ key, replaced: key !== null && run.key !== null ? run.replaced + 1 : 0 })
  }
  const older = passing
    .slice(0, -1)
    .map((notice) => notice.key)
    .join('\n')
  useEffect(() => {
    for (const each of older === '' ? [] : older.split('\n')) {
      settleToast(each)
    }
  }, [older])
  const plain = newest?.actions.length === 0
  const repeat = newest?.count ?? 0
  useEffect(() => {
    if (key === null || !plain) {
      return undefined
    }
    const timer = window.setTimeout(() => {
      settleToast(key)
    }, LINE_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [key, plain, repeat])
  return { newest, more: run.replaced + Math.max(0, repeat - 1) }
}

function Count({ more }: { more: number }) {
  return more > 0 ? (
    <span className="shrink-0 bg-muted px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">+{more}</span>
  ) : null
}

/** One passing notice in a line, with its own button, such as Undo, if it has one. */
function PassingLine({ notice, more }: { notice: ToastNotice; more: number }) {
  const gate = useArming(notice.key)
  const Icon = notice.icon ?? TONE_ICONS[notice.tone]
  const [action] = notice.actions
  const arms = action?.arms !== false
  return (
    <div
      role="status"
      data-notice="toast"
      data-notice-line
      data-notice-key={notice.key}
      data-notice-tone={notice.tone}
      className={cn(FRAME, action === undefined && 'pr-3')}
      style={{ zIndex: Z_NOTICES }}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{text(notice)}</span>
      <Count more={more} />
      {action !== undefined && (
        <Button
          size="sm"
          variant="ghost"
          className={cn('shrink-0', NOTICE_BUTTON, arms && ARMING)}
          aria-disabled={arms && !gate.armed}
          onClick={(arms ? gate.guard : (act: () => void) => act)(() => {
            action.onClick()
            settleToast(notice.key)
          })}
        >
          {action.icon !== undefined && <action.icon />}
          {action.label}
        </Button>
      )}
    </div>
  )
}

interface FailureProps {
  failures: readonly StackItem[]
  onDetails: () => void
  onDismiss: (key: string) => void
}

/** The newest failure in a line that stays until dismissed; Details opens the sheet. */
function FailureLine({ failures, onDetails, onDismiss }: FailureProps) {
  const newest = failures.at(-1)
  if (newest?.type !== 'toast') {
    return null
  }
  const { notice } = newest
  const line = notice.source === null ? text(notice) : `${notice.source}: ${text(notice)}`
  return (
    <div
      role="alert"
      data-notice="toast"
      data-notice-line
      data-notice-key={notice.key}
      data-notice-tone="failure"
      className={FRAME}
      style={{ zIndex: Z_NOTICES }}
    >
      <CircleX className="size-4 shrink-0 text-destructive" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{line}</span>
      <Count more={failures.length - 1 + notice.count - 1} />
      <Button size="sm" variant="ghost" className={cn('shrink-0', NOTICE_BUTTON)} onClick={onDetails}>
        Details
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        className={cn('shrink-0', NOTICE_BUTTON)}
        aria-label="Dismiss"
        onClick={() => {
          onDismiss(notice.key)
        }}
      >
        <X />
      </Button>
    </div>
  )
}

interface LineProps {
  passing: readonly ToastNotice[]
  failures: readonly StackItem[]
  /** True while the sheet is open, which then holds the failures. */
  hidden: boolean
  onDetails: () => void
  onDismiss: (key: string) => void
}

/**
 * A phone's top line: the newest passing notice for a moment, otherwise the newest failure until
 * dismissed. It overlays the content under the header, so nothing moves when it comes or goes.
 */
export function NoticeLine({ passing, failures, hidden, onDetails, onDismiss }: LineProps) {
  const { newest, more } = useNewest(passing)
  if (hidden) {
    return null
  }
  if (newest !== undefined) {
    return <PassingLine key={newest.key} notice={newest} more={more} />
  }
  return <FailureLine failures={failures} onDetails={onDetails} onDismiss={onDismiss} />
}
