import { diskHoldsText, diskTrendText, type DiskHealth, type DiskWatch } from '@seti/shared'
import { HardDrive } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'
import { bytesLabel } from '@/panels/resources/format'

const LEVEL_TEXT = { ok: '', warning: 'text-warning-text', failure: 'text-destructive' } as const

function DiskRow({ disk }: { disk: DiskWatch }) {
  const trend = diskTrendText(disk)
  const share = Math.round((disk.free_bytes / Math.max(1, disk.total_bytes)) * 100)
  return (
    <Hint slow text={disk.path}>
      <li className="flex min-w-0 items-start gap-2" data-level={disk.level}>
        <HardDrive className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <div className={cn(LEVEL_TEXT[disk.level])}>
            <span className="font-semibold tabular-nums">{bytesLabel(disk.free_bytes)}</span> free of{' '}
            {bytesLabel(disk.total_bytes)} ({share}%)
            <span className="text-muted-foreground"> for {diskHoldsText(disk.holds)}</span>
          </div>
          {trend !== null && (
            <div className={cn('text-xs', disk.level === 'ok' ? 'text-muted-foreground' : LEVEL_TEXT[disk.level])}>
              {trend[0]?.toUpperCase()}
              {trend.slice(1)}
            </div>
          )}
        </div>
      </li>
    </Hint>
  )
}

/** The disks Seti depends on with the week's trend, and what pauses while one is nearly full. */
export function DisksSection({ health }: { health: DiskHealth }) {
  if (health.disks.length === 0) {
    return null
  }
  return (
    <section aria-label="Disks" className="space-y-1 text-sm">
      <ul className="space-y-1">
        {health.disks.map((disk) => (
          <DiskRow key={disk.path} disk={disk} />
        ))}
      </ul>
      {health.paused.length > 0 && (
        <p className="text-xs text-destructive">Paused while a disk is nearly full: {health.paused.join(', ')}.</p>
      )}
    </section>
  )
}
