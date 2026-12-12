import { NO_DISK_FLOOR, type DiskHealth } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { announce, checkDisks, diskLine } from './disk-watch.js'
import { auditEvents } from './store/audit.js'

const HOUR = 60 * 60 * 1000
const GB = 1e9

const health = (level: DiskHealth['level']): DiskHealth => ({
  level,
  checked_at: new Date().toISOString(),
  paused: level === 'failure' ? ['nightly dreams', 'EA search indexing'] : [],
  floor: NO_DISK_FLOOR,
  disks: [
    {
      path: '/data',
      holds: ['data', 'work'],
      total_bytes: 500 * GB,
      free_bytes: (level === 'failure' ? 20 : 44) * GB,
      loss_per_day: 14 * GB,
      days_left: 3,
      level,
    },
  ],
})

const latest = async () => (await auditEvents.latest('system.disk_level_changed'))?.id ?? null

describe('the disk watch', () => {
  it("reads the disk holding Seti's data and the work root, with a sample for the trend", async () => {
    const read = await checkDisks()
    expect(read.checked_at).not.toBeNull()
    expect(read.disks.flatMap((disk) => disk.holds)).toContain('data')
    expect(read.disks.every((disk) => disk.free_bytes <= disk.total_bytes)).toBe(true)
  })

  it('tells the user once a day per level, and again when it gets worse', async () => {
    const at = Date.parse('2030-01-01T00:00:00.000Z')
    await announce(null, health('warning'), at)
    const first = await latest()
    expect(first).not.toBeNull()
    await announce('ok', health('warning'), at + HOUR)
    expect(await latest()).toBe(first)
    await announce('warning', health('failure'), at + 2 * HOUR)
    const failed = await auditEvents.latest('system.disk_level_changed')
    expect(failed?.id).not.toBe(first)
    expect(failed?.summary).toBe('Disk nearly full. Paused: nightly dreams, EA search indexing.')
    await announce('failure', health('failure'), at + 3 * HOUR)
    expect(await latest()).toBe(failed?.id)
    await announce('ok', health('warning'), at + 25 * HOUR)
    expect(await latest()).not.toBe(failed?.id)
  })

  it('says what the disk holds, its space and its trend in one line', () => {
    const [disk] = health('warning').disks
    expect(disk === undefined ? '' : diskLine(disk)).toBe(
      "Seti's data and the agents' work: 41 GB free of 466 GB, losing about 13 GB a day; full in about 3 days.",
    )
  })

  it('names Docker when it holds a large share of the disk, and not when its share is small', () => {
    const [disk] = health('warning').disks
    if (disk === undefined) {
      throw new Error('the fixture has a disk')
    }
    expect(diskLine({ ...disk, docker_bytes: 128 * GB })).toMatch(/full in about 3 days\. Docker holds 119 GB of it\.$/)
    expect(diskLine({ ...disk, docker_bytes: 10 * GB })).not.toContain('Docker')
  })
})
