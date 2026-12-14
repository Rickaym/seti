import fs from 'node:fs'
import path from 'node:path'
import { BACKUP_OFF, SAME_DISK_REASON, type BackupHealth, type BackupRun } from '@seti/shared'
import { BACKUP, BACKUP_DIR, type BackupConfig } from './config.js'
import { diskMounts, type Mount } from './disk-mounts.js'
import { backupStore } from './store/backup.js'

const HOUR_MS = 60 * 60 * 1000

/** The first interval of a fresh install runs from when this server started. */
const STARTED_AT = Date.now()

/** What the backup line is read from; tests pass them directly. */
export interface BackupFacts {
  intervalHours: number
  /** When backups started; with no good backup yet, the first interval runs from here. */
  since: number
  at: number
  folder: string
  lastRun: BackupRun | null
  lastGood: BackupRun | null
  sameDisk: boolean
}

const plural = (count: number, unit: string) => `${String(count)} ${unit}${count === 1 ? '' : 's'}`

const hoursText = (hours: number): string => (hours % 24 === 0 ? plural(hours / 24, 'day') : plural(hours, 'hour'))

function warnings(facts: BackupFacts, firstInterval: boolean): string[] {
  const { lastRun, lastGood, intervalHours } = facts
  const reasons: string[] = []
  if (lastRun !== null && !lastRun.ok) {
    reasons.push(`The last backup failed: ${lastRun.reason ?? 'Seti recorded no reason'}`)
  }
  if (lastGood !== null && facts.at - Date.parse(lastGood.at) > 2 * intervalHours * HOUR_MS) {
    reasons.push(`The last good backup is older than ${hoursText(2 * intervalHours)}`)
  }
  if (lastGood === null && !firstInterval && reasons.length === 0) {
    reasons.push(`No backup has succeeded in ${hoursText(intervalHours)}`)
  }
  if (facts.sameDisk && !(firstInterval && reasons.length === 0)) {
    reasons.push(SAME_DISK_REASON)
  }
  return reasons
}

/** A failed last run, or no good backup newer than two intervals: what the sidebar raises. */
function alarmed(facts: BackupFacts): boolean {
  const { lastRun, lastGood, intervalHours } = facts
  const newerThan = lastGood === null ? facts.since : Date.parse(lastGood.at)
  return (lastRun !== null && !lastRun.ok) || facts.at - newerThan > 2 * intervalHours * HOUR_MS
}

/**
 * The backup line: a warning when the last run failed, the last good backup is older than two
 * intervals or the folder shares the database's disk; with no backup yet, waiting one interval.
 */
export function backupHealthOf(facts: BackupFacts): BackupHealth {
  const firstInterval = facts.lastGood === null && facts.at - facts.since <= facts.intervalHours * HOUR_MS
  const reasons = warnings(facts, firstInterval)
  let level: BackupHealth['level'] = facts.lastGood === null ? 'waiting' : 'ok'
  if (reasons.length > 0) {
    level = 'warning'
  }
  return {
    level,
    folder: facts.folder,
    interval_hours: facts.intervalHours,
    last_good: facts.lastGood,
    last_run: facts.lastRun,
    same_disk: facts.sameDisk,
    reasons,
    alarm: alarmed(facts),
  }
}

/** The folder backups go to: the user's pick, else the default under Seti's home. */
export async function backupFolder(): Promise<string> {
  return (await backupStore.folder()) ?? BACKUP_DIR
}

/** The device of the folder, or of its nearest parent that exists yet. */
async function deviceOf(folder: string): Promise<number | null> {
  let current = folder
  let stat = await fs.promises.stat(current).catch(() => null)
  while (stat === null && path.dirname(current) !== current) {
    current = path.dirname(current)
    stat = await fs.promises.stat(current).catch(() => null)
  }
  return stat?.dev ?? null
}

/** Whether the folder shares a filesystem with PostgreSQL's data, else with Seti's data. */
export async function onDataDisk(folder: string, mounts: () => Promise<Mount[]> = diskMounts): Promise<boolean> {
  const dev = await deviceOf(folder)
  if (dev === null) {
    return false
  }
  const all = await mounts()
  const database = all.filter((mount) => mount.holds.includes('postgres'))
  const guarded = database.length > 0 ? database : all.filter((mount) => mount.holds.includes('data'))
  return guarded.some((mount) => mount.dev === dev)
}

/** The backup line as health shows it now; off without a backup key. */
export async function backupHealth(config: BackupConfig | null = BACKUP, at = Date.now()): Promise<BackupHealth> {
  const folder = await backupFolder()
  if (config === null) {
    return { ...BACKUP_OFF, folder }
  }
  const [lastRun, lastGood, sameDisk] = await Promise.all([
    backupStore.lastRun(),
    backupStore.lastGood(),
    onDataDisk(folder),
  ])
  return backupHealthOf({
    intervalHours: config.intervalHours,
    since: STARTED_AT,
    at,
    folder,
    lastRun,
    lastGood,
    sameDisk,
  })
}
