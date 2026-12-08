import { Hint } from '@/components/Hint'
import { useNow } from '@/hooks/useNow'
import { fullTime, relativeTime } from '@/lib/time'
import { cn } from '@/lib/utils'

const TICK_MS = 30_000

/** "9m ago", kept current, with the full date and time on hover. */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const now = useNow(true, TICK_MS)
  return (
    <Hint slow text={fullTime(iso)}>
      <time dateTime={iso} className={cn('tabular-nums', className)}>
        {relativeTime(iso, now)}
      </time>
    </Hint>
  )
}
