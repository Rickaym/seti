import { Bell, CircleCheck, CircleX, TriangleAlert, type LucideIcon } from 'lucide-react'
import { ARMING, NOTICE_BUTTON, NoticeCard } from '@/components/notices/NoticeCard'
import { NoticeMarkdown } from '@/components/notices/NoticeMarkdown'
import { Button } from '@/components/ui/button'
import { useArming } from '@/hooks/useArming'
import { toastLabel } from '@/lib/notice-stack'
import type { NoticeTone, ToastAction, ToastNotice } from '@/lib/toast'
import { cn } from '@/lib/utils'

export const TONE_ICONS: Record<NoticeTone, LucideIcon> = {
  info: Bell,
  success: CircleCheck,
  warning: TriangleAlert,
  failure: CircleX,
}

interface CardProps {
  notice: ToastNotice
  /** Changes each time the stack moves, which arms the acting buttons again. */
  layout: number
  /** Runs an action's handler and takes the notice away. */
  onAct: (action: ToastAction) => void
  onDismiss: () => void
}

/** A notice raised by Seti, a mod or the user's own action, in the same frame as a request's. */
export function ToastNoticeCard({ notice, layout, onAct, onDismiss }: CardProps) {
  const gate = useArming(layout)
  const { title, description, actions } = notice
  return (
    <NoticeCard
      kind="toast"
      head={{
        icon: notice.icon ?? TONE_ICONS[notice.tone],
        label: toastLabel(notice),
        tone: notice.tone,
        source: notice.source,
        at: notice.at,
        count: notice.count,
      }}
      noticeKey={notice.key}
      dismissHint="Dismiss"
      onDismiss={onDismiss}
    >
      <div className="flex min-w-0 flex-col gap-0.5 text-sm">
        <div className={cn('min-w-0 break-words font-medium', typeof title === 'string' && 'line-clamp-2')}>
          {typeof title === 'string' ? <NoticeMarkdown text={title} /> : title}
        </div>
        {description !== null && (
          <div
            className={cn(
              'min-w-0 text-xs break-words text-muted-foreground',
              typeof description === 'string' && 'line-clamp-3',
            )}
          >
            {typeof description === 'string' ? <NoticeMarkdown text={description} /> : description}
          </div>
        )}
      </div>
      {actions.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {actions.map((action, index) => {
            const Icon = action.icon
            const arms = action.arms !== false
            return (
              <Button
                key={action.label}
                size="sm"
                variant={index === actions.length - 1 ? 'default' : 'outline'}
                className={cn(NOTICE_BUTTON, arms && ARMING)}
                aria-disabled={arms && !gate.armed}
                onClick={
                  arms
                    ? gate.guard(() => {
                        onAct(action)
                      })
                    : () => {
                        onAct(action)
                      }
                }
              >
                {Icon !== undefined && <Icon />}
                {action.label}
              </Button>
            )
          })}
        </div>
      )}
    </NoticeCard>
  )
}
