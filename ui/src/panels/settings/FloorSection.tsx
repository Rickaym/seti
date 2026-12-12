import { floorDistanceText, type DbReserve, type DiskFloor } from '@seti/shared'
import { Database, Gauge } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'
import { bytesLabel } from '@/panels/resources/format'

function reserveText(reserve: DbReserve): string {
  if (reserve.state === 'kept') {
    return `${bytesLabel(reserve.bytes)} kept beside PostgreSQL's data, given to it if its disk runs out`
  }
  return reserve.state === 'released' ? `Not in place: ${reserve.why ?? ''}` : `None: ${reserve.why ?? ''}`
}

function waitingText(floor: DiskFloor): string | null {
  const names = floor.waiting.map((agent) => agent.title)
  if (names.length === 0) {
    return null
  }
  const shown = names.slice(0, 3).join(', ')
  const more = names.length > 3 ? ` and ${String(names.length - 3)} more` : ''
  return `Waiting for disk space: ${shown}${more}. Seti continues them once free space is back.`
}

/**
 * Seti's disk floor: how far the nearest disk is from it, what waits while a disk is under it,
 * and the reserve Seti keeps for PostgreSQL.
 */
export function FloorSection({ floor }: { floor: DiskFloor }) {
  const disk = floor.disk
  const waiting = waitingText(floor)
  return (
    <section aria-label="Disk floor" className="space-y-1 text-sm" data-under={floor.under ? '' : undefined}>
      {disk !== null && (
        <Hint text="Under the floor Seti starts no new turn, agent, clone, worktree, dream or index job; running turns go on">
          <div className="flex min-w-0 items-start gap-2">
            <Gauge className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <div className={cn('min-w-0', floor.under && 'text-warning-text')}>
              {floor.under ? 'New work waits: ' : 'Floor: '}
              <span className="tabular-nums">{floorDistanceText(disk)}</span>
              {floor.under && (
                <span className="text-muted-foreground">; work starts again over {bytesLabel(disk.clear_bytes)}</span>
              )}
            </div>
          </div>
        </Hint>
      )}
      {waiting !== null && <p className="pl-5.5 text-xs text-muted-foreground">{waiting}</p>}
      <div className="flex min-w-0 items-start gap-2" data-reserve={floor.reserve.state}>
        <Database className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 break-words">
          Database reserve: <span className="text-muted-foreground">{reserveText(floor.reserve)}</span>
        </div>
      </div>
    </section>
  )
}
