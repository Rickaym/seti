import { z } from 'zod'
import { formatBytes } from './attachments.js'
import { orDefault } from './lenient.js'

/** What a waiting turn needs back before it starts: disk space or memory. */
export const WAIT_RESOURCES = ['disk', 'memory'] as const
export type WaitResource = (typeof WAIT_RESOURCES)[number]

/**
 * Why an agent rests until room returns: its turn could not start under Seti's disk floor or
 * memory floor. Seti keeps what was sent to it and sends it, in order, once there is room again.
 */
export interface DiskWait {
  /** What it waits for; the disk when both are short. */
  resource: WaitResource
  /** When it began to wait. */
  since: string
  /** Free disk space or available memory, as last read while it waits. */
  free_bytes: number
  /** The disk's floor, or the memory a turn needs before it starts. */
  floor_bytes: number
  /** Messages Seti holds for it, sent once there is room. */
  messages: number
}

export const diskWaitSchema = z.object({
  resource: z.enum(WAIT_RESOURCES).catch('disk'),
  since: z.string(),
  free_bytes: z.number().nonnegative(),
  floor_bytes: z.number().nonnegative(),
  messages: z.number().int().nonnegative(),
})

/** A task response's room wait, null when it carries none or one this client cannot read. */
export const diskWaitField = orDefault<DiskWait | null>('disk_wait', diskWaitSchema.nullable(), null)

/** The state's name wherever it reads in words. */
export const DISK_WAIT_LABEL = 'Waits for disk space'
export const MEMORY_WAIT_LABEL = 'Waits for memory'

/** The wait's name in words, by what it waits for. */
export const waitLabel = (wait: Pick<DiskWait, 'resource'>): string =>
  wait.resource === 'memory' ? MEMORY_WAIT_LABEL : DISK_WAIT_LABEL

/**
 * "Waits for disk space: 8.0 GB free, floor 10.0 GB" or "Waits for memory: 1.2 GB free, needs
 * 2.4 GB", the reason line of a waiting agent.
 */
export function diskWaitLine(wait: Pick<DiskWait, 'resource' | 'free_bytes' | 'floor_bytes'>): string {
  const free = `${formatBytes(wait.free_bytes)} free`
  return wait.resource === 'memory'
    ? `${MEMORY_WAIT_LABEL}: ${free}, needs ${formatBytes(wait.floor_bytes)}`
    : `${DISK_WAIT_LABEL}: ${free}, floor ${formatBytes(wait.floor_bytes)}`
}
