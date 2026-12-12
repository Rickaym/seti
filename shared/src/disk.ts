import { formatBytes } from './attachments.js'

/** How full a disk Seti depends on is: fine, filling soon, or nearly full. */
export const DISK_LEVELS = ['ok', 'warning', 'failure'] as const
export type DiskLevel = (typeof DISK_LEVELS)[number]

/** What lives on a disk: Seti's own data, the agents' work root, or the PostgreSQL data. */
export const DISK_HOLDS = ['data', 'work', 'postgres'] as const
export type DiskHold = (typeof DISK_HOLDS)[number]

/** One disk as Seti last read it, with its free space over the past week. */
export interface DiskWatch {
  /** A folder on the disk that Seti reads it through. */
  path: string
  holds: DiskHold[]
  total_bytes: number
  free_bytes: number
  /** Bytes the week's steady trend loses a day; null when free space is not clearly falling. */
  loss_per_day: number | null
  /** Days until it is full at that rate; null without a clear loss. */
  days_left: number | null
  level: DiskLevel
  /** What Docker's data takes on this disk, when its data root is here and it was measured. */
  docker_bytes?: number
}

/** The disks Seti reads on a slow timer, the worst level among them and what that level pauses. */
export interface DiskHealth {
  level: DiskLevel
  disks: DiskWatch[]
  /** Null until the first read. */
  checked_at: string | null
  /** Seti's own optional jobs that wait while a disk is nearly full. */
  paused: string[]
  /** Whether Seti starts new work, the agents waiting for space and the database reserve. */
  floor: DiskFloor
}

const HOLD_WORDS: Record<DiskHold, string> = { data: "Seti's data", work: "the agents' work", postgres: 'PostgreSQL' }

/** What a disk holds in words: "Seti's data, the agents' work and PostgreSQL". */
export function diskHoldsText(holds: readonly DiskHold[]): string {
  const words = holds.map((hold) => HOLD_WORDS[hold])
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`
}

/** A projection this far out is not worth saying. */
const DAYS_LEFT_SHOWN = 30

/** "losing about 14 GB a day; full in about 3 days", or null when the trend is not clear. */
export function diskTrendText(disk: Pick<DiskWatch, 'loss_per_day' | 'days_left'>): string | null {
  if (disk.loss_per_day === null) {
    return null
  }
  const loss = `losing about ${formatBytes(Math.round(disk.loss_per_day))} a day`
  const days = disk.days_left
  if (days === null || days > DAYS_LEFT_SHOWN) {
    return loss
  }
  if (days < 1) {
    return `${loss}; full within a day`
  }
  const whole = Math.round(days)
  return `${loss}; full in about ${String(whole)} ${whole === 1 ? 'day' : 'days'}`
}

/**
 * The database reserve: a file Seti keeps on PostgreSQL's disk and deletes when that disk is
 * about to run out, so the database has room to finish its writes.
 */
export interface DbReserve {
  /** kept: the file is in place; released: Seti deleted it for the database; skipped: none kept. */
  state: 'kept' | 'released' | 'skipped'
  /** The size Seti keeps it at on this disk. */
  bytes: number
  path: string | null
  /** Why it was released or skipped; null while kept. */
  why: string | null
}

/** The disk nearest its floor, with the levels Seti acts at on it. */
export interface FloorDisk {
  path: string
  holds: DiskHold[]
  free_bytes: number
  /** Under this free space Seti starts no new work. */
  floor_bytes: number
  /** Work starts again once free space is back at this, a margin above the floor. */
  clear_bytes: number
  /** At this free space Seti deletes the database reserve. */
  critical_bytes: number
}

/** An agent resting until free space returns. */
export interface FloorWaiter {
  id: string
  title: string
}

/** Whether Seti starts new work, by the free space of the disks it uses. */
export interface DiskFloor {
  /** True while a disk is under its floor: no new turn, agent, clone, worktree, dream or index job. */
  under: boolean
  /** When the disk went under the floor; null while Seti starts work. */
  since: string | null
  disk: FloorDisk | null
  /** Agents that wait for disk space, the longest waiting first. */
  waiting: FloorWaiter[]
  reserve: DbReserve
}

export const NO_DISK_FLOOR: DiskFloor = {
  under: false,
  since: null,
  disk: null,
  waiting: [],
  reserve: { state: 'skipped', bytes: 0, path: null, why: 'Seti has not read the disks yet' },
}

export const NO_DISK_HEALTH: DiskHealth = { level: 'ok', disks: [], checked_at: null, paused: [], floor: NO_DISK_FLOOR }

/** "8.0 GB free, under the 10.0 GB floor": how far free space is from the floor. */
export function floorDistanceText(disk: Pick<FloorDisk, 'free_bytes' | 'floor_bytes'>): string {
  const free = formatBytes(disk.free_bytes)
  const floor = formatBytes(disk.floor_bytes)
  return disk.free_bytes < disk.floor_bytes
    ? `${free} free, under the ${floor} floor`
    : `${free} free, ${formatBytes(disk.free_bytes - disk.floor_bytes)} above the ${floor} floor`
}

/** Why Seti starts no new work now, the same words for the user, the EA and agents. */
export function floorRefusalText(disk: Pick<FloorDisk, 'free_bytes' | 'floor_bytes' | 'holds'> | null): string {
  const where = disk === null ? 'a disk Seti uses' : `the disk with ${diskHoldsText(disk.holds)}`
  const room = disk === null ? '' : ` (${floorDistanceText(disk)})`
  return `Free space on ${where} is under Seti's floor${room}, so Seti starts no new work until it is back. Free space in Settings > Storage.`
}
