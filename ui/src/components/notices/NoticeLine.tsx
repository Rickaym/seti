import { useEffect, useState } from 'react'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { useFade } from '@/components/motion/use-fade'
import { usePresence } from '@/components/motion/use-presence'
import { ARMING, NOTICE_BUTTON } from '@/components/notices/NoticeCard'
import { TONE_ICONS } from '@/components/notices/ToastNoticeCard'
import { Button } from '@/components/ui/button'
import { useArming } from '@/hooks/useArming'
import { Z_NOTICES } from '@/lib/stacking'
import { settleToast, type ToastNotice } from '@/lib/toast'
import { cn } from '@/lib/utils'

/** How long a passing notice shows on a phone, and one with a button such as Undo. */
const LINE_MS = 2500
const ACTION_LINE_MS = 5000

/** Under the app header, inset like the content, clear of the notch. */
const FRAME =
  'fixed top-[calc(3.25rem+env(safe-area-inset-top))] sideways:top-[calc(0.25rem+env(safe-area-inset-top))] right-[calc(1rem+env(safe-area-inset-right))] left-[calc(1rem+env(safe-area-inset-left))] flex h-11 items-center gap-2 border bg-popover pl-3 text-sm text-popover-foreground pointer-events-none typing:hidden rounded-xl border-input shadow-xl'

const text = (notice: ToastNotice): string =>
  typeof notice.title === 'string' ? notice.title : (notice.line ?? notice.label ?? 'Notice')

/**
 * The newest passing notice; an older one still showing leaves for it and counts toward its
 * "+N". It leaves after `LINE_MS`, or `ACTION_LINE_MS` when it has a button.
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
    if (key === null) {
      return undefined
    }
    const timer = window.setTimeout(
      () => {
        settleToast(key)
      },
      plain ? LINE_MS : ACTION_LINE_MS,
    )
    return () => {
      window.clearTimeout(timer)
    }
  }, [key, plain, repeat])
  return { newest, more: run.replaced + Math.max(0, repeat - 1) }
}

function Count({ more }: { more: number }) {
  return more > 0 ? (
    <span className="shrink-0 bg-muted px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums rounded-md">
      +{more}
    </span>
  ) : null
}

interface LineProps {
  notice: ToastNotice
  more: number
  state: { leaving: boolean; entering: boolean }
  onLeft: () => void
}

/** One passing notice in a line, with its own button, such as Undo, if it has one. */
function PassingLine({ notice, more, state, onLeft }: LineProps) {
  const gate = useArming(notice.key)
  const fade = useFade(state, onLeft)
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
      {...fade}
      className={cn(FRAME, action === undefined && 'pr-3', fade.className)}
      style={{ zIndex: Z_NOTICES }}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <MarkdownLine text={text(notice)} />
      </span>
      <Count more={more} />
      {action !== undefined && (
        <Button
          size="sm"
          variant="ghost"
          className={cn('pointer-events-auto shrink-0', NOTICE_BUTTON, arms && ARMING)}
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

const keyOf = (notice: ToastNotice) => notice.key

/**
 * A phone's top line: the newest passing notice for a moment, under the header. It overlays the
 * content, so nothing moves when it comes or goes, and taps pass through it but for its button.
 * It pops in and out; a newer notice pops in over the one that leaves for it.
 */
export function NoticeLine({ passing, hidden }: { passing: readonly ToastNotice[]; hidden: boolean }) {
  const { newest, more } = useNewest(passing)
  const { entries, left } = usePresence(hidden || newest === undefined ? [] : [newest], keyOf)
  return entries.map((entry) => (
    <PassingLine
      key={entry.key}
      notice={entry.item}
      more={entry.leaving ? 0 : more}
      state={entry}
      onLeft={() => {
        left(entry.key)
      }}
    />
  ))
}
