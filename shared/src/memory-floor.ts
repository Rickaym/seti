import { formatBytes } from './attachments.js'
import type { FloorWaiter } from './disk.js'

/** Whether Seti starts new turns, by the memory the host has available. */
export interface MemoryFloor {
  /** True while available memory is under the floor: new turns wait; running turns go on. */
  under: boolean
  /** When memory went under the floor; null while turns start. */
  since: string | null
  /** MemAvailable as last read; null where Seti cannot read it, and then every turn starts. */
  available_bytes: number | null
  total_bytes: number | null
  /** Under this much available a new turn waits. */
  floor_bytes: number
  /** Turns start again once this much is available, a margin above the floor. */
  clear_bytes: number
  /** Agents whose turn waits for memory, user-started first, then the longest waiting. */
  waiting: FloorWaiter[]
}

export const NO_MEMORY_FLOOR: MemoryFloor = {
  under: false,
  since: null,
  available_bytes: null,
  total_bytes: null,
  floor_bytes: 0,
  clear_bytes: 0,
  waiting: [],
}

/** Whether health shows the memory line: under the floor, or turns still wait to start. */
export const memoryShort = (memory: Pick<MemoryFloor, 'under' | 'waiting'>): boolean =>
  memory.under || memory.waiting.length > 0

/** "1.2 GB free, needs 2.4 GB": available memory against what a waiting turn needs. */
export function memoryRoomText(memory: Pick<MemoryFloor, 'available_bytes' | 'clear_bytes'>): string {
  const free = memory.available_bytes === null ? 'unknown' : formatBytes(memory.available_bytes)
  return `${free} free, needs ${formatBytes(memory.clear_bytes)}`
}

/** "2 agents wait for memory", or null when none does. */
export function memoryWaitersText(waiting: number): string | null {
  if (waiting === 0) {
    return null
  }
  return waiting === 1 ? '1 agent waits for memory' : `${String(waiting)} agents wait for memory`
}
