import { z } from 'zod'
import { formatBytes } from './attachments.js'
import { orDefault } from './lenient.js'

/**
 * Why an agent rests until free space returns: its turn could not start under Seti's disk floor.
 * Seti keeps what was sent to it and sends it, in order, once the disk has room again.
 */
export interface DiskWait {
  /** When it began to wait. */
  since: string
  /** Free space on the disk under its floor, as last read while it waits. */
  free_bytes: number
  floor_bytes: number
  /** Messages Seti holds for it, sent once the disk has room. */
  messages: number
}

export const diskWaitSchema = z.object({
  since: z.string(),
  free_bytes: z.number().nonnegative(),
  floor_bytes: z.number().nonnegative(),
  messages: z.number().int().nonnegative(),
})

/** A task response's disk wait, null when it carries none or one this client cannot read. */
export const diskWaitField = orDefault<DiskWait | null>('disk_wait', diskWaitSchema.nullable(), null)

/** The state's name wherever it reads in words. */
export const DISK_WAIT_LABEL = 'Waits for disk space'

/** "Waits for disk space: 8.0 GB free, floor 10.0 GB", the reason line of a waiting agent. */
export const diskWaitLine = (wait: Pick<DiskWait, 'free_bytes' | 'floor_bytes'>): string =>
  `${DISK_WAIT_LABEL}: ${formatBytes(wait.free_bytes)} free, floor ${formatBytes(wait.floor_bytes)}`
