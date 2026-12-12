import {
  diskDockerText,
  diskHoldsText,
  diskTrendText,
  type DiskHealth,
  type DiskWatch,
  type DockerUsage,
} from '@seti/shared'
import { HardDrive } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'
import { bytesLabel } from '@/panels/resources/format'
import { DockerUsageRow } from './DockerUsageRow'
import { FloorSection } from './FloorSection'

const LEVEL_TEXT = { ok: '', warning: 'text-warning-text', failure: 'text-destructive' } as const

function DiskRow({ disk, docker }: { disk: DiskWatch; docker: DockerUsage | null }) {
  const trend = diskTrendText(disk)
  const dockerText = disk.level === 'ok' ? null : diskDockerText(disk)
  const share = Math.round((disk.free_bytes / Math.max(1, disk.total_bytes)) * 100)
  return (
    <li className="min-w-0 space-y-1" data-level={disk.level}>
      <Hint slow text={disk.path}>
        <div className="flex min-w-0 items-start gap-2">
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
            {dockerText !== null && <div className={cn('text-xs', LEVEL_TEXT[disk.level])}>{dockerText}.</div>}
          </div>
        </div>
      </Hint>
      {docker !== null && <DockerUsageRow docker={docker} elsewhere={false} />}
    </li>
  )
}

/**
 * The disks Seti depends on with the week's trend, what pauses while one is nearly full, the
 * disk floor and the database reserve.
 */
export function DisksSection({ health, docker }: { health: DiskHealth; docker: DockerUsage | null }) {
  if (health.disks.length === 0) {
    return null
  }
  const onRow = docker !== null && health.disks.some((disk) => disk.path === docker.disk_path)
  return (
    <section aria-label="Disks" className="space-y-1 text-sm">
      <ul className="space-y-1">
        {health.disks.map((disk) => (
          <DiskRow key={disk.path} disk={disk} docker={docker?.disk_path === disk.path ? docker : null} />
        ))}
      </ul>
      {docker !== null && !onRow && <DockerUsageRow docker={docker} elsewhere />}
      {health.paused.length > 0 && (
        <p className="text-xs text-destructive">Paused while a disk is nearly full: {health.paused.join(', ')}.</p>
      )}
      <FloorSection floor={health.floor} />
    </section>
  )
}
