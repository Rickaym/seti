import fs from 'node:fs'
import { formatBytes, type DbReserve } from '@seti/shared'
import { audit } from './audit.js'
import { DATABASE_URL, DB_RESERVE_ON, RESERVE_ROOT, SETI_HOME } from './config.js'
import { errorText } from './error-text.js'
import { RESERVE_FILE, RESERVE_PART, removeReserveFile } from './owned-files.js'
import { diskStore } from './store/disk.js'

const MB = 1024 ** 2
const GB = 1024 ** 3
const CHUNK = 8 * MB

/** The reserve on a disk of `total` bytes: 2 GB, or a hundredth of a smaller disk, in whole MB. */
export const reserveBytes = (total: number): number => Math.floor(Math.min(2 * GB, total / 100) / MB) * MB

/** Where the reserve can live, or why Seti keeps none. */
export type ReservePlace = { dir: string } | { skip: string }

const LOCAL_HOSTS = new Set(['', 'localhost', '127.0.0.1', '[::1]'])

/** Whether the database URL names this machine: a unix socket, or a loopback address. */
export function localDatabase(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.searchParams.get('host')
    return LOCAL_HOSTS.has(parsed.hostname) && (host === null || host.startsWith('/') || LOCAL_HOSTS.has(host))
  } catch {
    return false
  }
}

const devOf = async (dir: string) => (await fs.promises.stat(dir).catch(() => null))?.dev ?? null

/**
 * Seti's own folder when it shares PostgreSQL's disk, read from the database itself; otherwise
 * why there is no reserve: a remote database, a data folder Seti cannot read, or another disk.
 */
export async function findReservePlace(
  url = DATABASE_URL,
  postgresDir = diskStore.postgresDir,
  on = DB_RESERVE_ON,
): Promise<ReservePlace> {
  if (!on) {
    return { skip: 'A development or test run keeps no reserve' }
  }
  if (!localDatabase(url)) {
    return { skip: 'PostgreSQL runs on another host, so its disk is not one Seti can keep room on' }
  }
  const dir = await postgresDir()
  const dataDev = dir === null ? null : await devOf(dir)
  if (dataDev === null) {
    return { skip: 'Seti cannot read where PostgreSQL keeps its data, so it cannot tell which disk that is' }
  }
  if (dataDev !== (await devOf(SETI_HOME))) {
    return { skip: "PostgreSQL's data is on another disk than Seti's data folder, so Seti keeps no reserve there" }
  }
  return { dir: RESERVE_ROOT }
}

/** The reserve's disk as last read, and the free space at which Seti acts on it. */
export interface ReserveRoom {
  free: number
  total: number
  /** At or under this free space the reserve goes to the database. */
  critical: number
  /** The reserve comes back once free space, less the reserve, is at least this. */
  clear: number
}

let place: Promise<ReservePlace> | null = null
let state: DbReserve = { state: 'skipped', bytes: 0, path: null, why: 'Seti has not read the disks yet' }
let making: Promise<void> | null = null
let released: string | null = null

/** The reserve as Seti last left it. */
export const reserveState = (): DbReserve => state

/** Forgets what Seti learnt of the reserve; tests start over with their own place. */
export function resetReserve(found?: ReservePlace): void {
  place = found === undefined ? null : Promise.resolve(found)
  state = { state: 'skipped', bytes: 0, path: null, why: 'Seti has not read the disks yet' }
  released = null
}

const fileBytes = async (file: string) => (await fs.promises.lstat(file).catch(() => null))?.size ?? null

/** Writes the reserve in full under a part name, then names it, so a half file never counts. */
async function writeReserve(bytes: number): Promise<void> {
  await fs.promises.mkdir(RESERVE_ROOT, { recursive: true, mode: 0o700 })
  await removeReserveFile(RESERVE_PART)
  const handle = await fs.promises.open(RESERVE_PART, 'wx', 0o600)
  try {
    const zeros = Buffer.alloc(Math.min(CHUNK, bytes))
    for (let written = 0; written < bytes; written += zeros.length) {
      await handle.write(zeros, 0, Math.min(zeros.length, bytes - written))
    }
    await handle.sync()
  } finally {
    await handle.close()
  }
  await fs.promises.rename(RESERVE_PART, RESERVE_FILE)
}

async function makeReserve(bytes: number): Promise<void> {
  try {
    await writeReserve(bytes)
  } catch (e) {
    await removeReserveFile(RESERVE_PART).catch(() => false)
    state = { state: 'released', bytes, path: RESERVE_FILE, why: `Seti could not write it: ${errorText(e)}` }
    return
  }
  const back = released !== null
  released = null
  state = { state: 'kept', bytes, path: RESERVE_FILE, why: null }
  await audit.record({
    actor: 'system',
    kind: 'system.db_reserve_restored',
    subject_type: 'system',
    summary: `${back ? 'Restored' : 'Made'} the ${formatBytes(bytes)} database reserve beside PostgreSQL's data`,
    detail: { path: RESERVE_FILE, bytes, restored: back },
  })
}

async function release(bytes: number, room: ReserveRoom): Promise<void> {
  if (!(await removeReserveFile(RESERVE_FILE))) {
    return
  }
  released = `Free space fell to ${formatBytes(room.free)}, at or under ${formatBytes(room.critical)}, so Seti gave the reserve to the database`
  state = { state: 'released', bytes, path: RESERVE_FILE, why: released }
  await audit.record({
    actor: 'system',
    kind: 'system.db_reserve_released',
    subject_type: 'system',
    summary: `Deleted the ${formatBytes(bytes)} database reserve to give PostgreSQL room`,
    detail: { path: RESERVE_FILE, bytes, free_bytes: room.free, critical_bytes: room.critical },
  })
}

/**
 * Keeps the reserve on PostgreSQL's disk: deletes it at the critical level, and makes it, or
 * makes it again, once free space less the reserve is back at the clear level. Waits for a
 * write it starts only when `wait` is set, as tests do; the watch lets it run.
 */
export async function keepReserve(room: ReserveRoom | null, wait = false): Promise<DbReserve> {
  place ??= findReservePlace()
  const found = await place
  if ('skip' in found) {
    state = { state: 'skipped', bytes: 0, path: null, why: found.skip }
    return state
  }
  if (room === null) {
    return state
  }
  const bytes = reserveBytes(room.total)
  const kept = await fileBytes(RESERVE_FILE)
  if (kept !== null && making === null) {
    if (room.free <= room.critical) {
      await release(bytes, room)
      return state
    }
    state = { state: 'kept', bytes: kept, path: RESERVE_FILE, why: null }
    return state
  }
  if (making === null && room.free - bytes >= room.clear) {
    making = makeReserve(bytes).finally(() => {
      making = null
    })
  } else if (making === null) {
    state = { state: 'released', bytes, path: RESERVE_FILE, why: released ?? 'Seti makes it once the disk has room' }
  }
  if (wait && making !== null) {
    await making
  }
  return state
}
