import { diskDockerText, diskHoldsText, diskTrendText, floorDistanceText, type DiskHealth } from '@seti/shared'
import { HardDrive } from 'lucide-react'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { diskTone } from '@/components/status-bar/tone'
import { useSystem } from '@/hooks/useSystem'
import { navigate } from '@/lib/route'
import { bytesLabel } from '@/panels/resources/format'

const TITLE = { warning: 'Disk filling up', failure: 'Disk nearly full' } as const
const FLOOR_TITLE = 'New work waits for disk space'

/** The floor's line on hover: how far the disk is from it and the agents that wait. */
function FloorHint({ floor }: { floor: DiskHealth['floor'] }) {
  if (!floor.under || floor.disk === null) {
    return null
  }
  const waiting = floor.waiting.length
  return (
    <span>
      {diskHoldsText(floor.disk.holds)}: {floorDistanceText(floor.disk)}.
      {waiting > 0 && ` ${String(waiting)} ${waiting === 1 ? 'agent waits' : 'agents wait'} for space.`}
    </span>
  )
}

/**
 * Shows only while a disk Seti uses fills within days, is nearly full or is under Seti's floor,
 * where new work waits; opens Storage.
 */
export function DiskItem() {
  const disk = useSystem().data?.disk
  const under = disk?.floor.under === true
  if (disk === undefined || (disk.level === 'ok' && !under)) {
    return null
  }
  const level = disk.level === 'ok' ? 'warning' : disk.level
  const title = under ? FLOOR_TITLE : TITLE[level]
  const worst = disk.disks.filter((entry) => entry.level !== 'ok')
  const shares = (worst.length > 0 ? worst : disk.disks).map(
    (entry) => entry.free_bytes / Math.max(1, entry.total_bytes),
  )
  const least = Math.min(...shares)
  return (
    <StatusBarItem
      label={title}
      name="Disk"
      tone={diskTone(level)}
      tooltip={
        <ItemHint title={title}>
          <FloorHint floor={disk.floor} />
          {worst.map((entry) => {
            const trend = diskTrendText(entry)
            const docker = diskDockerText(entry)
            return (
              <span key={entry.path}>
                {diskHoldsText(entry.holds)}: {bytesLabel(entry.free_bytes)} free
                {trend === null ? '' : `, ${trend}`}.{docker === null ? '' : ` ${docker}.`}
              </span>
            )
          })}
          {disk.paused.length > 0 && <span>Paused: {disk.paused.join(', ')}.</span>}
          <span>Click for storage.</span>
        </ItemHint>
      }
      onClick={() => {
        navigate('settings', 'storage')
      }}
    >
      <HardDrive className="size-3.5" />
      <span className="tabular-nums">{Math.round(least * 100)}%</span>
    </StatusBarItem>
  )
}
