import { answerWords, type PermissionRequest } from '@seti/shared'
import { Bell, Check, X } from 'lucide-react'
import { createElement, useEffect, type RefObject } from 'react'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { ARMING, NOTICE_BUTTON } from '@/components/notices/NoticeCard'
import { TONE_ICONS } from '@/components/notices/ToastNoticeCard'
import { ASK_ICONS } from '@/components/requests/RequestNoticeCard'
import { useAnswer, type Settled } from '@/components/requests/use-answer'
import { Button } from '@/components/ui/button'
import { useArming } from '@/hooks/useArming'
import { entryLine, questionLine, toastText, type StackItem } from '@/lib/notice-stack'
import { noticeAsk, quickAnswers } from '@/lib/request-weight'
import { Z_NOTICES } from '@/lib/stacking'
import { cn } from '@/lib/utils'
import { answerPermission } from '@/panels/requests/answer'
import { CALM_ANSWER } from '@/panels/tasks/calm-classes'
import { STACK_GAP, STACK_OBSTACLES } from './stack-place'
import type { NoticeEntries } from './use-notice-entries'
import { useStack } from './use-stack'

/** What the bar stays clear of: composers, live call controls and sheets rising from the bottom. */
const BAR_OBSTACLES = `${STACK_OBSTACLES}, [data-slot="sheet-content"][data-side="bottom"]`

/** What the bar takes above what it stands on: its 44 px line and the gap under it. */
const BAR_ROOM = 44 + STACK_GAP

/**
 * Publishes the bar's room as `--notice-bar-room` while it shows, so a transcript can scroll its
 * last line and its floating buttons clear of the bar.
 */
function useBarRoom(shown: boolean) {
  useEffect(() => {
    if (!shown) {
      return undefined
    }
    const root = document.documentElement
    root.style.setProperty('--notice-bar-room', `${String(BAR_ROOM)}px`)
    return () => {
      root.style.removeProperty('--notice-bar-room')
    }
  }, [shown])
}

/** The longest answer the bar offers in place; longer words wait for the sheet. */
const ANSWER_MAX = 6

/** A light call Seti put in plain words, with no message to read first, and its answer's word. */
function barAnswer(entry: StackItem): { request: PermissionRequest; agent: string; label: string } | null {
  if (entry.type !== 'request' || entry.item.notice.kind !== 'permission') {
    return null
  }
  const { request } = entry.item.notice
  const answers = quickAnswers(entry.item.notice)
  const label = answerWords(request.plain).allow
  const quiet = request.plain !== null && request.plain.message === null
  return answers.weight === 'light' && quiet && label.length <= ANSWER_MAX
    ? { request, agent: entry.item.agent, label }
    : null
}

interface AnswerProps {
  answer: { request: PermissionRequest; agent: string; label: string }
  /** Changes when the bar moves or shows another entry, which arms the answer again. */
  layout: string
  onSettled: (settled: Settled) => void
}

/** The one answer the bar offers, armed as a notification's answers are. */
function BarAnswer({ answer, layout, onSettled }: AnswerProps) {
  const gate = useArming(layout)
  const { busy, run } = useAnswer(onSettled, gate)
  return (
    <Button
      size="sm"
      className={cn('mr-1 shrink-0', NOTICE_BUTTON, ARMING, CALM_ANSWER)}
      disabled={busy}
      aria-disabled={!gate.armed}
      aria-label={`${answer.label}: ${answer.agent}`}
      onClick={() => {
        run(async () => answerPermission(answer.request, { decision: 'allow', scope: 'agent' }), 'Allowed')
      }}
    >
      <Check />
      {answer.label}
    </Button>
  )
}

/** What the bar says about its newest entry to tests and styles: a request, or the notice's tone. */
function entryData(entry: StackItem | undefined, hidden: boolean) {
  if (entry === undefined || hidden) {
    return {}
  }
  if (entry.type !== 'toast') {
    return { 'data-notice': 'bar' }
  }
  return { 'data-notice': 'toast', 'data-notice-key': entry.key, 'data-notice-tone': entry.notice.tone }
}

const failed = (entry: StackItem | undefined): boolean => entry?.type === 'toast' && entry.notice.tone === 'failure'

function iconOf(entry: StackItem | undefined) {
  if (entry === undefined) {
    return Bell
  }
  return entry.type === 'request'
    ? ASK_ICONS[noticeAsk(entry.item.notice)]
    : (entry.notice.icon ?? TONE_ICONS[entry.notice.tone])
}

function BarIcon({ entry }: { entry: StackItem | undefined }) {
  const icon = iconOf(entry)
  return createElement(icon, {
    className: cn('size-4 shrink-0 text-muted-foreground', failed(entry) && 'text-destructive'),
    'aria-hidden': true,
  })
}

/** The entry's line: a request's in plain words, a notice's with its Markdown drawn. */
function BarText({ entry }: { entry: StackItem }) {
  const question = entry.type === 'request' ? questionLine(entry.item) : null
  if (question !== null) {
    return (
      <>
        {`${question.who}: `}
        <MarkdownLine text={question.prompt} />
      </>
    )
  }
  if (entry.type === 'request') {
    return <>{entryLine(entry)}</>
  }
  const { notice } = entry
  return (
    <>
      {notice.source !== null && `${notice.source}: `}
      <MarkdownLine text={toastText(notice)} />
    </>
  )
}

/** A failure in the bar is dismissed in place; it stays until then. */
function BarDismiss({ entry, onDismiss }: { entry: StackItem; onDismiss: (key: string) => void }) {
  return failed(entry) ? (
    <Button
      size="icon-sm"
      variant="ghost"
      className={cn('mr-1 shrink-0', NOTICE_BUTTON)}
      aria-label="Dismiss"
      onClick={() => {
        onDismiss(entry.key)
      }}
    >
      <X />
    </Button>
  ) : null
}

interface BarProps {
  /** What waits on the user and was not answered here yet, oldest first. */
  pending: readonly StackItem[]
  entries: NoticeEntries
  main: RefObject<HTMLElement | null>
  /** True while the sheet is open, which then holds every notice. */
  hidden: boolean
  onOpen: () => void
}

/**
 * A phone's one notification line: the newest waiting item, a count of the rest and at most one
 * safe answer, low over the content, clear of the reply box and the status bar. It gives way to
 * the keyboard; tapping it opens the sheet.
 */
export function NoticeBar({ pending, entries, main, hidden, onOpen }: BarProps) {
  const { ref, spot, layout } = useStack(entries.dismiss, main, BAR_OBSTACLES)
  const newest = pending.at(-1)
  const answer = newest === undefined ? null : barAnswer(newest)
  const line = newest === undefined ? '' : entryLine(newest)
  const more = pending.length - 1
  useBarRoom(newest !== undefined && !hidden)
  const name = more > 0 ? `Notifications: ${line}, ${String(more)} more` : `Notifications: ${line}`
  return (
    <div
      ref={ref}
      role="region"
      aria-label="Waiting"
      aria-live="polite"
      data-notice-bar
      {...entryData(newest, hidden)}
      className={cn(
        'fixed left-[calc(1rem+env(safe-area-inset-left))] box-content flex h-11 items-center border bg-popover text-popover-foreground typing:hidden',
        'rounded-xl border-input shadow-xl data-[notice-tone=failure]:border-destructive/45',
        (newest === undefined || hidden) && 'hidden',
      )}
      style={{ bottom: spot.bottom, right: spot.right, zIndex: Z_NOTICES }}
    >
      <button
        type="button"
        className="focus-ring flex h-full min-w-0 flex-1 items-center gap-2 pr-2 pl-3 text-left text-sm"
        aria-label={name}
        onClick={onOpen}
      >
        <BarIcon entry={newest} />
        <span className="min-w-0 flex-1 truncate">{newest !== undefined && <BarText entry={newest} />}</span>
        {newest?.type === 'request' && answer === null && (
          <span className="shrink-0 text-xs font-medium text-primary">Review</span>
        )}
        {more > 0 && (
          <span className="shrink-0 bg-muted px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums rounded-md">
            +{more}
          </span>
        )}
      </button>
      {newest !== undefined && <BarDismiss entry={newest} onDismiss={entries.dismiss} />}
      {newest !== undefined && answer !== null && (
        <BarAnswer
          key={newest.key}
          answer={answer}
          layout={`${String(layout)}:${newest.key}`}
          onSettled={(settled) => {
            if (newest.type === 'request') {
              entries.settle(newest.item, settled)
            }
            if (!settled.ok) {
              onOpen()
            }
          }}
        />
      )}
    </div>
  )
}

/** While the keyboard is up the bar steps aside; this count keeps what waits in sight. */
export function NoticeChip({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-notice-chip
      aria-label={`${String(count)} notifications`}
      className={cn(
        'focus-ring fixed top-[env(safe-area-inset-top)] right-[calc(0.25rem+env(safe-area-inset-right))] hidden size-11 items-center justify-center',
        count > 0 && 'typing:flex',
      )}
      style={{ zIndex: Z_NOTICES }}
      onClick={onOpen}
    >
      <span className="flex items-center gap-1 border border-border bg-popover py-0.5 text-xs text-popover-foreground tabular-nums shadow-sm rounded-full px-2">
        <Bell className="size-3.5" aria-hidden />
        {count}
      </span>
    </button>
  )
}
