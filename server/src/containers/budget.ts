import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { DOCKER_CAP_LEVER, DOCKER_FLOOR_LEVER, type DockerStop } from '@seti/shared'
import { FAILURE_FREE_SHARE } from '../disk-trend.js'

const run = promisify(execFile)
const FLOOR_MS = 15_000
const CAP_MS = 60_000

/** Images, containers, volumes and build cache one agent's engine may keep: a full e2e stack is
 * 1 to 2 GB, so 20 GB leaves room for several without letting one agent fill a shared disk. */
const STORAGE_CAP_BYTES = 20 * 1024 ** 3

const GB = 1024 ** 3

/** Free space no engine starts or pulls under, on any disk: its cap and 10 GB to spare. */
export const FLOOR_MIN_BYTES = STORAGE_CAP_BYTES + 10 * GB

/** The share of a disk, in percent, under which Seti pauses its own work, and the engine too. */
export const FLOOR_PERCENT = Math.round(100 * FAILURE_FREE_SHARE)

/** Whole GB in `bytes`, rounded down, as the floor's messages state it. */
export const wholeGb = (bytes: number) => String(Math.floor(bytes / GB))

/** Free space under which the engine neither starts nor pulls on a disk of `total` bytes. */
const floorBytes = (total: number) => Math.max((total * FLOOR_PERCENT) / 100, FLOOR_MIN_BYTES)

const UNITS: Readonly<Record<string, number>> = { B: 1, kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }

/** The bytes in `docker system df` sizes such as `1.2GB`, one per line. */
export function dfBytes(text: string): number {
  let total = 0
  for (const line of text.split('\n')) {
    const found = /^([\d.]+)\s*([kKMGT]?B)/.exec(line.trim())
    if (found?.[1] !== undefined && found[2] !== undefined) {
      total += Number(found[1]) * (UNITS[found[2]] ?? 1)
    }
  }
  return total
}

/** Where Seti keeps why it stopped an agent's engine: beside its sandbox, in no sandbox's view. */
const stopFile = (dir: string) => path.join(dir, 'engine', 'stopped.json')

/** Why Seti stopped the agent's engine for its budget, or null while it may run. */
export function stoppedFor(dir: string): DockerStop | null {
  try {
    return JSON.parse(fs.readFileSync(stopFile(dir), 'utf8')) as DockerStop
  } catch {
    return null
  }
}

function recordStop(dir: string, stop: DockerStop): void {
  fs.mkdirSync(path.dirname(stopFile(dir)), { recursive: true, mode: 0o700 })
  fs.writeFileSync(stopFile(dir), JSON.stringify(stop), { mode: 0o600 })
}

/** Forgets a budget stop, as when Docker goes off and its storage goes with it. */
export const clearStop = (dir: string) => {
  fs.rmSync(path.dirname(stopFile(dir)), { recursive: true, force: true })
}

/** The free space of the disk under `dir` and the engine's floor on it, or null when unread. */
export function diskRoom(dir: string): { free: number; floor: number } | null {
  try {
    const stats = fs.statfsSync(dir)
    return { free: stats.bavail * stats.bsize, floor: floorBytes(stats.blocks * stats.bsize) }
  } catch {
    return null
  }
}

/** Why the engine may not run for the disk under `dir`, or null while that disk has room. */
export function underFloor(dir: string): DockerStop | null {
  const room = diskRoom(dir)
  if (room !== null && room.free >= room.floor) {
    return null
  }
  const why =
    room === null
      ? 'Seti cannot read the free space of the disk that holds its storage'
      : `The disk that holds its storage has under ${wholeGb(room.floor)} GB free`
  return { kind: 'floor', why, lever: DOCKER_FLOOR_LEVER }
}

const capStop = (): DockerStop => ({
  kind: 'cap',
  why: 'Its containers, images and volumes passed 20 GB',
  lever: DOCKER_CAP_LEVER,
})

/**
 * Lets a stopped engine start again, or throws why not: one stopped for its storage cap stays
 * stopped until Docker goes off; one stopped for the disk starts once the disk has room.
 */
export function admitStart(dir: string): void {
  const stopped = stoppedFor(dir)
  if (stopped?.kind === 'cap') {
    throw new Error(`${stopped.why}. ${stopped.lever}`)
  }
  const stop = underFloor(dir)
  if (stop !== null) {
    recordStop(dir, stop)
    throw new Error(`${stop.why}. ${stop.lever}`)
  }
  clearStop(dir)
}

interface Watched {
  dir: string
  socket: string
  log: string
}

async function docker(watched: Watched, args: string[]): Promise<string> {
  const config = path.join(path.dirname(watched.socket), 'cli')
  fs.mkdirSync(config, { recursive: true, mode: 0o700 })
  const env = { PATH: process.env.PATH ?? '', DOCKER_HOST: `unix://${watched.socket}`, DOCKER_CONFIG: config }
  const { stdout } = await run('docker', args, { env, timeout: 60_000 })
  return stdout
}

const stored = async (watched: Watched) => dfBytes(await docker(watched, ['system', 'df', '--format', '{{.Size}}']))

/** Why the engine must stop for its storage, after pruning what it can, or null while it fits. */
async function overCap(watched: Watched): Promise<DockerStop | null> {
  if ((await stored(watched)) <= STORAGE_CAP_BYTES) {
    return null
  }
  await docker(watched, ['image', 'prune', '-af'])
  await docker(watched, ['builder', 'prune', '-af'])
  fs.appendFileSync(watched.log, 'Seti pruned unused images and build cache: storage was over its 20 GB cap\n')
  return (await stored(watched)) > STORAGE_CAP_BYTES ? capStop() : null
}

/**
 * Checks the engine's disk every 15 s and its storage every minute until stopped; once either is
 * over it records why, so the engine stays stopped, and calls `stop`. A failed reading is logged.
 */
export function watchBudget(watched: Watched, stop: (why: DockerStop) => void): () => void {
  let ticks = 0
  const over = (why: DockerStop) => {
    recordStop(watched.dir, why)
    stop(why)
  }
  const timer = setInterval(() => {
    const floor = underFloor(watched.dir)
    if (floor !== null) {
      over(floor)
      return
    }
    ticks += 1
    if (ticks % (CAP_MS / FLOOR_MS) !== 0) {
      return
    }
    overCap(watched)
      .then((why) => {
        if (why !== null) {
          over(why)
        }
      })
      .catch((e: unknown) => {
        fs.appendFileSync(watched.log, `Seti could not read its storage use: ${String(e).slice(0, 200)}\n`)
      })
  }, FLOOR_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
  }
}
