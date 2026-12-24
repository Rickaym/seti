import type { PermissionRequest } from '@seti/shared'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'
import { deniesAt, timeLeftLabel, useTimeLeft } from '@/panels/tasks/use-countdown'

const LAST_MINUTES_MS = 5 * 60_000

/** When Seti denies the unanswered request, once it is near; nothing before or while off. */
export function PermissionCountdown({ request }: { request: PermissionRequest }) {
  const time = useTimeLeft(request)
  if (time?.near !== true) {
    return null
  }
  return (
    <Hint text={deniesAt(time.at)}>
      <span
        className={cn('ml-auto text-meta text-muted-foreground', time.left <= LAST_MINUTES_MS && 'text-warning-text')}
      >
        denies in {timeLeftLabel(time.left)}
      </span>
    </Hint>
  )
}
