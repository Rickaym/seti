import fs from 'node:fs'
import {
  diskDockerText,
  diskHoldsText,
  diskTrendText,
  formatBytes,
  NO_DISK_HEALTH,
  type DiskHealth,
  type DiskHold,
  type DiskLevel,
  type DiskWatch,
} from '@seti/shared'
import { audit } from './audit.js'
import { SCRATCH_ROOT, SETI_HOME } from './config.js'
import { diskLevel, diskTrend, TREND_WINDOW_MS, worsened, worstLevel } from './disk-trend.js'
import { dockerBytesOn } from './docker-usage.js'
import { errorText } from './error-text.js'
import { pushToEveryDevice } from './notifications.js'
import { diskStore } from './store/disk.js'

/** Free space moves over hours, so a read every 10 minutes is soon enough and costs nothing. */
const CHECK_MS = 10 * 60_000
/** A level notifies once a day at most, however often the disk crosses it. */
const NOTIFY_EVERY_MS = 24 * 60 * 60_000
/** Seti's own optional jobs that write to disk, held back while a disk is nearly full. */
const PAUSED_JOBS = ['nightly dreams', 'EA search indexing'] as const

let health: DiskHealth = NO_DISK_HEALTH
let postgresDir: { dir: string | null } | null = null

/** The disks as last read; nothing until the first read. */
export const diskHealth = (): DiskHealth => health

/** Why Seti's own optional jobs wait now, or null when they may run. */
export const diskPause = (): string | null =>
  health.level === 'failure' ? 'a disk Seti uses is nearly full, so Seti pauses its optional jobs' : null

interface Mount {
  path: string
  holds: DiskHold[]
  dev: number
}

/** The disks holding Seti's data, the work root and PostgreSQL's data, one entry per device. */
async function mounts(): Promise<Mount[]> {
  postgresDir ??= { dir: await diskStore.postgresDir() }
  const wanted: [DiskHold, string | null][] = [
    ['data', SETI_HOME],
    ['work', SCRATCH_ROOT],
    ['postgres', postgresDir.dir],
  ]
  const found: Mount[] = []
  for (const [hold, dir] of wanted) {
    const stat = dir === null ? null : await fs.promises.stat(dir).catch(() => null)
    const same = stat === null ? undefined : found.find((mount) => mount.dev === stat.dev)
    if (same !== undefined) {
      same.holds.push(hold)
    } else if (stat !== null && dir !== null) {
      found.push({ path: dir, holds: [hold], dev: stat.dev })
    }
  }
  return found
}

async function readDisk(mount: Mount, at: number): Promise<DiskWatch | null> {
  const stats = await fs.promises.statfs(mount.path).catch(() => null)
  if (stats === null) {
    return null
  }
  const total = stats.blocks * stats.bsize
  const free = stats.bavail * stats.bsize
  const key = mount.holds.join('+')
  await diskStore.add(key, new Date(at).toISOString(), free, total)
  const trend = diskTrend(await diskStore.since(key, new Date(at - TREND_WINDOW_MS).toISOString()), total, at)
  const level = diskLevel(free, total, trend.days_left)
  const docker = dockerBytesOn(mount.dev)
  const disk = { path: mount.path, holds: mount.holds, total_bytes: total, free_bytes: free, ...trend, level }
  return docker === undefined ? disk : { ...disk, docker_bytes: docker }
}

/**
 * "Seti's data: 44 GB free of 503 GB, losing about 14 GB a day; full in about 3 days.", naming
 * Docker when it is among the disk's largest consumers.
 */
export function diskLine(disk: DiskWatch): string {
  const trend = diskTrendText(disk)
  const space = `${formatBytes(disk.free_bytes)} free of ${formatBytes(disk.total_bytes)}`
  const rate = trend === null ? '' : `, ${trend}`
  const docker = diskDockerText(disk)
  const named = docker === null ? '' : ` ${docker}.`
  return `${diskHoldsText(disk.holds)}: ${space}${rate}.${named}`
}

const TITLES: Record<Exclude<DiskLevel, 'ok'>, string> = {
  warning: 'Disk filling up',
  failure: 'Disk nearly full',
}

/** One push and one audit entry when a disk gets worse, each level at most once a day. */
export async function announce(before: DiskLevel | null, next: DiskHealth, at: number): Promise<void> {
  if (next.level === 'ok' || (before !== null && !worsened(before, next.level))) {
    return
  }
  const last = await diskStore.notifiedAt(next.level)
  if (last !== null && at - Date.parse(last) < NOTIFY_EVERY_MS) {
    return
  }
  await diskStore.notified(next.level, new Date(at).toISOString())
  const lines = next.disks.filter((disk) => disk.level !== 'ok').map(diskLine)
  const paused = next.paused.length > 0 ? ` Paused: ${next.paused.join(', ')}.` : ''
  const body = `${lines.join(' ')}${paused} Open Storage to free space.`
  await pushToEveryDevice({ title: TITLES[next.level], body, tag: 'disk', url: '/#settings/storage', kind: 'disk' })
  await audit.record({
    actor: 'system',
    kind: 'system.disk_level_changed',
    subject_type: 'system',
    summary: `${TITLES[next.level]}.${paused}`,
    detail: { level: next.level, disks: next.disks.map(diskLine) },
  })
}

/** Reads every disk once, keeps the sample and tells the user when one got worse. */
export async function checkDisks(at = Date.now()): Promise<DiskHealth> {
  const before = health.checked_at === null ? null : health.level
  const disks = (await Promise.all((await mounts()).map(async (mount) => readDisk(mount, at)))).filter(
    (disk) => disk !== null,
  )
  const level = worstLevel(disks.map((disk) => disk.level))
  health = { level, disks, checked_at: new Date(at).toISOString(), paused: level === 'failure' ? [...PAUSED_JOBS] : [] }
  await diskStore.prune(new Date(at - TREND_WINDOW_MS).toISOString())
  await announce(before, health, at)
  return health
}

let checking: Promise<DiskHealth> | null = null

/** The disks as read within `maxAgeMs`, else read now; statfs is cheap, so opening Storage may. */
export async function diskHealthWithin(maxAgeMs: number, at = Date.now()): Promise<DiskHealth> {
  if (health.checked_at !== null && at - Date.parse(health.checked_at) <= maxAgeMs) {
    return health
  }
  checking ??= checkDisks(at).finally(() => {
    checking = null
  })
  return checking
}

/** Reads the disks now and then every `CHECK_MS`. */
export function startDiskWatch(): void {
  const run = () => {
    checkDisks().catch((e: unknown) => {
      process.stderr.write(`disk watch: ${errorText(e)}\n`)
    })
  }
  run()
  setInterval(run, CHECK_MS).unref()
}
