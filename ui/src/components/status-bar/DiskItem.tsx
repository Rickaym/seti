import { diskDockerText, diskHoldsText, diskTrendText } from '@seti/shared'
import { HardDrive } from 'lucide-react'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { diskTone } from '@/components/status-bar/tone'
import { useSystem } from '@/hooks/useSystem'
import { navigate } from '@/lib/route'
import { bytesLabel } from '@/panels/resources/format'

const TITLE = { warning: 'Disk filling up', failure: 'Disk nearly full' } as const

/** Shows only while a disk Seti uses fills within days or is nearly full; opens Storage. */
export function DiskItem() {
  const disk = useSystem().data?.disk
  if (disk === undefined || disk.level === 'ok') {
    return null
  }
  const worst = disk.disks.filter((entry) => entry.level !== 'ok')
  const least = Math.min(...worst.map((entry) => entry.free_bytes / Math.max(1, entry.total_bytes)))
  return (
    <StatusBarItem
      label={TITLE[disk.level]}
      name="Disk"
      tone={diskTone(disk.level)}
      tooltip={
        <ItemHint title={TITLE[disk.level]}>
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
      <HardDrive className="size-3" />
      <span className="tabular-nums">{Math.round(least * 100)}%</span>
    </StatusBarItem>
  )
}
