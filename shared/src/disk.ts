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
}

export const NO_DISK_HEALTH: DiskHealth = { level: 'ok', disks: [], checked_at: null, paused: [] }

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
