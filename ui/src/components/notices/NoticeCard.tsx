import { X, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { CALM_CONTROLS } from '@/components/ui/calm-overlay'
import { ageLabel } from '@/lib/time'
import type { NoticeTone } from '@/lib/toast'
import { cn } from '@/lib/utils'

/** Touch-size buttons on a phone, compact ones beside a mouse. */
export const NOTICE_BUTTON = 'pointer-coarse:h-11 pointer-coarse:px-3'

/** Buttons that act look quiet until armed, and ignore clicks and keys until then. */
export const ARMING = 'transition-opacity duration-300 aria-disabled:opacity-50'

/** A Calm notification: a rounded card with a soft shadow; a failure keeps a faint failure edge. */
const CALM_NOTICE = cn(
  'calm:gap-2 calm:rounded-[14px] calm:border-input calm:px-3.5 calm:py-3 calm:shadow-xl',
  'calm:data-[notice-tone=failure]:border-destructive/45',
  CALM_CONTROLS,
)

const TONE_TEXT: Record<NoticeTone, string> = {
  info: 'text-muted-foreground',
  success: 'text-muted-foreground',
  warning: 'text-warning-text',
  failure: 'text-destructive',
}

interface NoticeHead {
  icon: LucideIcon
  /** The kind, such as Permission, Failed or Finished. */
  label: string
  tone: NoticeTone
  /** Who it is about, such as the agent's name; null for the user's own actions. */
  source: string | null
  at: string
  /** Repeats of the same kind about the same subject, shown as a count past one. */
  count: number
}

interface CardProps {
  /** A request that holds an agent, or any other notice. */
  kind: 'request' | 'toast'
  head: NoticeHead
  /** The key Esc dismisses it by. */
  noticeKey: string
  describedBy?: string
  dismissHint: string
  onDismiss: () => void
  children: ReactNode
}

/** Every notification's frame: icon, kind, source, age and dismiss, then its body and buttons. */
export function NoticeCard({ kind, head, noticeKey, describedBy, dismissHint, onDismiss, children }: CardProps) {
  const { icon: Icon, label, tone, source, at, count } = head
  const name = source === null ? label : `${label} from ${source}`
  return (
    <section
      aria-label={name}
      aria-describedby={describedBy}
      data-notice={kind}
      data-notice-key={noticeKey}
      data-notice-tone={tone}
      className={cn(
        'pointer-events-auto flex flex-col gap-1.5 border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md',
        CALM_NOTICE,
      )}
    >
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className={cn('size-3.5 shrink-0', TONE_TEXT[tone])} aria-hidden />
        <span className={cn('shrink-0', tone === 'failure' && 'text-destructive')}>{label}</span>
        {source !== null && (
          <>
            <span aria-hidden>&middot;</span>
            <span className="min-w-0 truncate font-medium text-foreground">{source}</span>
          </>
        )}
        {count > 1 && (
          <span className="shrink-0 tabular-nums" aria-label={`${String(count)} times`}>
            &times;{count}
          </span>
        )}
        <time dateTime={at} className="ml-auto shrink-0 tabular-nums">
          {ageLabel(at)}
        </time>
        <Hint text={dismissHint}>
          <Button
            size="icon-xs"
            variant="ghost"
            className={cn('-mr-1.5', NOTICE_BUTTON)}
            aria-label={kind === 'request' ? `Dismiss: ${source ?? label}` : 'Dismiss'}
            onClick={onDismiss}
          >
            <X />
          </Button>
        </Hint>
      </div>
      {children}
    </section>
  )
}
