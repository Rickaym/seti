import fs from 'node:fs'
import { memoryRoomText, type FloorWaiter, type MemoryFloor } from '@seti/shared'
import { z } from 'zod'
import { audit } from './audit.js'
import { TEST_MEMORY_FILE } from './config.js'
import { floorUnder, refreshWaiting } from './disk-floor.js'
import { errorText } from './error-text.js'
import { parseMeminfo } from './proc.js'
import { diskWaits, type WaitRoom } from './store/disk-waits.js'

const GB = 1024 ** 3
/** `memory_share`: a new turn waits while less than this share of the host's memory is available. */
const FLOOR_SHARE = 0.1
/** `memory_min`: or less than this, whichever is more, so a small host keeps room for its turns. */
const FLOOR_MIN_BYTES = 2 * GB
/** `memory_clear`: turns start again a fifth above the floor, so memory near it does not flap. */
const CLEAR_SHARE = 1.2
/** `memory_check`: memory moves within seconds and /proc/meminfo is cheap to read. */
const CHECK_MS = 15_000
/** `memory_fresh`: a start reads memory again when the last read is older than this. */
const FRESH_MS = 5000
/** `turn_memory`: what a turn Seti continues is counted to take before the host shows it. */
export const TURN_BYTES = GB
/** `turn_settle`: how long a continued turn is counted that way. */
const SETTLE_MS = 60_000

/** The host's available and total memory in bytes. */
export interface Memory {
  available: number
  total: number
}

/** Reads the host's memory; tests pass their own. */
type MemoryReader = () => Promise<Memory | null>

const testMemorySchema = z.object({ available: z.number().nonnegative(), total: z.number().positive() })

async function testMemory(): Promise<Memory | null> {
  try {
    const parsed = testMemorySchema.safeParse(JSON.parse(await fs.promises.readFile(TEST_MEMORY_FILE, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** MemAvailable and MemTotal from the text of /proc/meminfo; null on a kernel without them. */
export function memoryFromMeminfo(text: string): Memory | null {
  if (!/^MemAvailable:/m.test(text)) {
    return null
  }
  const info = parseMeminfo(text)
  return info.totalBytes > 0 ? { available: info.availableBytes, total: info.totalBytes } : null
}

/** The host's memory from /proc/meminfo; null where there is none to read, as off Linux. */
async function readMemory(): Promise<Memory | null> {
  if (TEST_MEMORY_FILE !== '') {
    return testMemory()
  }
  const text = await fs.promises.readFile('/proc/meminfo', 'utf8').catch(() => null)
  return text === null ? null : memoryFromMeminfo(text)
}

/** The available memory under which a new turn waits on a host of `total` bytes, and back over. */
export function memoryLevels(total: number): { floor: number; clear: number } {
  const floor = Math.round(Math.max(total * FLOOR_SHARE, FLOOR_MIN_BYTES))
  return { floor, clear: Math.round(floor * CLEAR_SHARE) }
}

let under = false
let since: string | null = null
let reading: Memory | null = null
let readAt = 0
let waiting: FloorWaiter[] = []
let continued: { at: number; bytes: number }[] = []
const clearedListeners: (() => void)[] = []

const levels = () => memoryLevels(reading?.total ?? 0)

/** True while available memory is under the floor, so new turns wait. */
export const memoryUnder = (): boolean => under

/** Available memory against the floor and the agents waiting for it, as last read. */
export function memoryFloor(): MemoryFloor {
  const { floor, clear } = reading === null ? { floor: 0, clear: 0 } : levels()
  return {
    under,
    since,
    available_bytes: reading?.available ?? null,
    total_bytes: reading?.total ?? null,
    floor_bytes: floor,
    clear_bytes: clear,
    waiting,
  }
}

/** Why a new turn waits now, the same words for the user, the EA and agents; null while it starts. */
const memoryRefusal = (): string | null =>
  under
    ? `Available memory is under Seti's floor (${memoryRoomText(memoryFloor())}), so new turns wait until it is back.`
    : null

/** Why a dream waits now: memory under the floor, or turns that still wait for it go first. */
export const memoryDreamRefusal = (): string | null =>
  memoryRefusal() ?? (waiting.length > 0 ? 'Turns that wait for memory start first.' : null)

/** Forgets what was read; tests start each case from a host with memory to spare. */
export function resetMemory(): void {
  under = false
  since = null
  reading = null
  readAt = 0
  waiting = []
  continued = []
}

const reserved = (at: number): number => {
  continued = continued.filter((turn) => at - turn.at < SETTLE_MS)
  return continued.reduce((sum, turn) => sum + turn.bytes, 0)
}

/** What a memory wait shows: what is free, and the clear level plus what new turns take. */
export const memoryRoom = (at = Date.now()): WaitRoom => ({
  resource: 'memory',
  free: reading?.available ?? 0,
  floor: levels().clear + reserved(at),
})

/** Keeps the waiting list current after a hold or a release, for health and the EA. */
export async function refreshWaiters(): Promise<void> {
  await refreshWaiting()
  waiting = await diskWaits.waiters('memory')
}

async function announce(next: boolean, at: number): Promise<void> {
  const room = memoryRoomText(memoryFloor())
  await audit.record({
    actor: 'system',
    kind: next ? 'system.memory_floor_crossed' : 'system.memory_floor_cleared',
    subject_type: 'system',
    summary: next ? `Memory low: new turns wait. ${room}.` : `Memory has room again. ${room}.`,
    detail: {
      available_bytes: reading?.available ?? null,
      floor_bytes: levels().floor,
      clear_bytes: levels().clear,
      waiting: waiting.length,
      at: new Date(at).toISOString(),
    },
  })
}

/** Under the floor goes under; back over it takes the clear level. A host Seti cannot read admits. */
async function settle(at: number): Promise<void> {
  const level = under ? levels().clear : levels().floor
  const next = reading !== null && reading.available < level
  waiting = await diskWaits.waiters('memory')
  if (next !== under) {
    under = next
    since = next ? new Date(at).toISOString() : null
    if (next) {
      // Under the floor the reading already shows what the continued turns took.
      continued = []
    }
    await announce(next, at)
    if (!next) {
      for (const listener of clearedListeners) {
        listener()
      }
    }
  }
  if (under && !floorUnder()) {
    await diskWaits.room(memoryRoom(at))
    await refreshWaiters()
  }
}

/** How a check reads memory; tests pass a fake reading and a fixed time. */
export interface MemoryRead {
  read?: MemoryReader
  at?: number
}

async function readFloor(options: MemoryRead): Promise<MemoryFloor> {
  const at = options.at ?? Date.now()
  reading = await (options.read ?? readMemory)()
  readAt = at
  await settle(at)
  return memoryFloor()
}

let chain: Promise<MemoryFloor> = Promise.resolve(memoryFloor())

/** Reads memory once and moves the floor with its hysteresis; one at a time. */
export async function checkMemory(options: MemoryRead = {}): Promise<MemoryFloor> {
  chain = chain.then(
    async () => readFloor(options),
    async () => readFloor(options),
  )
  return chain
}

/** Why a new turn waits now, from a read at most a few seconds old; null while it starts. */
export async function freshMemoryRefusal(at = Date.now()): Promise<string | null> {
  if (at - readAt > FRESH_MS) {
    await checkMemory({ at })
  }
  return memoryRefusal()
}

/**
 * Whether a waiting turn that takes up to `bytes` may start now: memory over the clear level
 * after what turns continued within `turn_settle` take, so a group of them does not overshoot.
 */
export async function admitTurn(bytes: number, at = Date.now()): Promise<boolean> {
  if ((await freshMemoryRefusal(at)) !== null) {
    return false
  }
  if (reading === null) {
    return true
  }
  if (reading.available - reserved(at) < levels().clear) {
    if (!floorUnder()) {
      await diskWaits.room(memoryRoom(at))
      await refreshWaiters()
    }
    return false
  }
  continued.push({ at, bytes })
  return true
}

/** Reads memory now and then every `memory_check`; `cleared` runs when it is back over the floor. */
export function startMemoryFloor(cleared: () => void): void {
  clearedListeners.push(cleared)
  const run = () => {
    checkMemory().catch((e: unknown) => {
      process.stderr.write(`memory floor: ${errorText(e)}\n`)
    })
  }
  run()
  setInterval(run, CHECK_MS).unref()
}
