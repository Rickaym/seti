import {
  diskHoldsText,
  floorDistanceText,
  floorRefusalText,
  formatBytes,
  type DiskFloor,
  type FloorDisk,
  type FloorWaiter,
} from '@seti/shared'
import { audit } from './audit.js'
import { keepReserve, reserveState, type ReserveRoom } from './db-reserve.js'
import { diskMounts, type Mount } from './disk-mounts.js'
import { readRoom, type RoomReader } from './disk-room.js'
import { diskFloorBytes } from './disk-trend.js'
import { errorText } from './error-text.js'
import { diskWaits } from './store/disk-waits.js'

const GB = 1024 ** 3
/** `floor_min`: no new work starts under Seti's failure level, or this much free if more. */
const WORK_FLOOR_MIN_BYTES = 10 * GB
/** `floor_clear`: work starts again a fifth above the floor, so a disk near it does not flap. */
const CLEAR_SHARE = 1.2
/** `floor_critical`: at half the floor the database reserve goes to PostgreSQL. */
const CRITICAL_SHARE = 0.5
/** `floor_check`: statfs is cheap and clones fill a disk fast, so the floor is read often. */
const CHECK_MS = 30_000
/** A start reads the disks again when the last read is older than this. */
const FRESH_MS = 5000

/** The free space at which Seti acts on a disk of `total` bytes. */
export function floorLevels(total: number): { floor: number; clear: number; critical: number } {
  const floor = Math.round(diskFloorBytes(total, WORK_FLOOR_MIN_BYTES))
  return { floor, clear: Math.round(floor * CLEAR_SHARE), critical: Math.round(floor * CRITICAL_SHARE) }
}

/** What crossing the floor sets off; the server registers the clean-ups and the waiting agents. */
export type FloorChange = 'crossed' | 'cleared'

let under = false
let since: string | null = null
let nearest: FloorDisk | null = null
let waiting: FloorWaiter[] = []
let readAt = 0
let loaded = false
type FloorListener = (change: FloorChange, notice: FloorNotice) => void
const listeners: FloorListener[] = []

/** Runs `listener` when a disk goes under the floor and when every disk is back over it. */
export function onFloorChange(listener: FloorListener): void {
  listeners.push(listener)
}

/** True while a disk is under the floor, so Seti starts no new work. */
export const floorUnder = (): boolean => under

/** Why Seti starts no new work now, or null while it does. */
export const floorRefusal = (): string | null => (under ? floorRefusalText(nearest) : null)

/** The disk nearest its floor as last read; null before the first read. */
export const floorDisk = (): FloorDisk | null => nearest

/** The floor, the agents waiting for space and the reserve, as last read. */
export const diskFloor = (): DiskFloor => ({ under, since, disk: nearest, waiting, reserve: reserveState() })

/** Forgets what was read; tests start each case from a disk with room. */
export function resetFloor(): void {
  under = false
  since = null
  nearest = null
  waiting = []
  readAt = 0
  loaded = false
}

function floorOf(mount: Mount, room: { free: number; total: number }): FloorDisk {
  const levels = floorLevels(room.total)
  return {
    path: mount.path,
    holds: mount.holds,
    free_bytes: room.free,
    floor_bytes: levels.floor,
    clear_bytes: levels.clear,
    critical_bytes: levels.critical,
  }
}

const margin = (disk: FloorDisk) => disk.free_bytes - disk.floor_bytes

/** Under the floor on any disk goes under; back over it takes every disk past its clear level. */
function nextUnder(disks: readonly FloorDisk[]): boolean {
  const level = (disk: FloorDisk) => (under ? disk.clear_bytes : disk.floor_bytes)
  return disks.some((disk) => disk.free_bytes < level(disk))
}

/** The one notice a crossing gets: the push's title and words. */
export interface FloorNotice {
  title: string
  body: string
}

function noticeOf(change: FloorChange, disk: FloorDisk, waiters: number): FloorNotice {
  const space = `${diskHoldsText(disk.holds)}: ${floorDistanceText(disk)}`
  if (change === 'crossed') {
    const back = formatBytes(disk.clear_bytes)
    return {
      title: 'Disk full: new work waits',
      body: `${space}. Seti starts no new turn, agent, clone or dream until it is back over ${back}; running turns go on. Open Storage to free space.`,
    }
  }
  const continuing = waiters === 1 ? '1 waiting agent continues' : `${String(waiters)} waiting agents continue`
  return { title: 'Disk has room again', body: `${space}. ${continuing} now.` }
}

async function announce(change: FloorChange, disk: FloorDisk, at: number): Promise<FloorNotice> {
  const notice = noticeOf(change, disk, waiting.length)
  await audit.record({
    actor: 'system',
    kind: change === 'crossed' ? 'system.disk_floor_crossed' : 'system.disk_floor_cleared',
    subject_type: 'system',
    summary: `${notice.title}. ${diskHoldsText(disk.holds)}: ${floorDistanceText(disk)}.`,
    detail: {
      path: disk.path,
      free_bytes: disk.free_bytes,
      floor_bytes: disk.floor_bytes,
      waiting: waiting.length,
      at: new Date(at).toISOString(),
    },
  })
  return notice
}

async function settle(disks: readonly FloorDisk[], at: number): Promise<void> {
  if (!loaded) {
    since = await diskWaits.underSince()
    under = since !== null
    loaded = true
  }
  const closest = disks.reduce((a, b) => (margin(b) < margin(a) ? b : a))
  nearest = closest
  const next = nextUnder(disks)
  if (next !== under) {
    under = next
    since = next ? new Date(at).toISOString() : null
    await diskWaits.setUnder(since)
    waiting = await diskWaits.waiters('disk')
    const change = next ? 'crossed' : 'cleared'
    const notice = await announce(change, closest, at)
    for (const listener of listeners) {
      listener(change, notice)
    }
  }
  if (under) {
    await diskWaits.room({ resource: 'disk', free: closest.free_bytes, floor: closest.floor_bytes })
  }
}

/** How a check reads the disks; tests pass a fake reading and a fixed time. */
export interface FloorRead {
  read?: RoomReader
  mounts?: () => Promise<Mount[]>
  at?: number
  /** Waits for a reserve write it starts, as tests do. */
  waitReserve?: boolean
}

async function readFloor(options: FloorRead): Promise<DiskFloor> {
  const at = options.at ?? Date.now()
  const read = options.read ?? readRoom
  const disks: FloorDisk[] = []
  let reserveRoom: ReserveRoom | null = null
  for (const mount of await (options.mounts ?? diskMounts)()) {
    const room = await read(mount.path)
    if (room !== null) {
      const disk = floorOf(mount, room)
      disks.push(disk)
      if (mount.holds.includes('postgres')) {
        reserveRoom = { free: room.free, total: room.total, critical: disk.critical_bytes, clear: disk.clear_bytes }
      }
    }
  }
  readAt = at
  if (disks.length > 0) {
    await settle(disks, at)
  }
  await keepReserve(reserveRoom, options.waitReserve === true)
  waiting = await diskWaits.waiters('disk')
  return diskFloor()
}

let chain: Promise<DiskFloor> = Promise.resolve(diskFloor())

/** Reads the disks once, moves the floor with its hysteresis and keeps the reserve; one at a time. */
export async function checkFloor(options: FloorRead = {}): Promise<DiskFloor> {
  chain = chain.then(
    async () => readFloor(options),
    async () => readFloor(options),
  )
  return chain
}

/** Why no new work starts now, from a read at most a few seconds old; null while it may. */
export async function freshFloorRefusal(at = Date.now()): Promise<string | null> {
  if (at - readAt > FRESH_MS) {
    await checkFloor({ at })
  }
  return floorRefusal()
}

/** Keeps the waiting list current after a hold or a release, for health and the EA. */
export async function refreshWaiting(): Promise<void> {
  waiting = await diskWaits.waiters('disk')
}

/** Reads the floor now and then every `floor_check`. */
export function startDiskFloor(): void {
  const run = () => {
    checkFloor().catch((e: unknown) => {
      process.stderr.write(`disk floor: ${errorText(e)}\n`)
    })
  }
  run()
  setInterval(run, CHECK_MS).unref()
}
