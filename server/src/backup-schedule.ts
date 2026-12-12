import fs from 'node:fs'
import path from 'node:path'
import type { BackupRun } from '@seti/shared'
import { audit } from './audit.js'
import { backupFolder } from './backup-health.js'
import { backupDatabase, listBackups, nextBackupDelay, readBackupPublicKey } from './backup.js'
import type { BackupConfig } from './config.js'
import { now } from './db.js'
import { errorText } from './error-text.js'
import { redactSecrets } from './scrub.js'
import { backupStore } from './store/backup.js'

const HOUR_MS = 60 * 60 * 1000
const REASON_MAX = 300

/** A failure as one plain line, with anything that looks like a credential taken out. */
export const failureReason = (e: unknown): string =>
  redactSecrets(errorText(e)).replace(/\s+/g, ' ').trim().slice(0, REASON_MAX)

/** Takes one encrypted backup into `dir`; the outcome becomes a backup run, never a throw. */
async function takeBackup(url: string, dir: string, config: BackupConfig): Promise<BackupRun> {
  const at = now()
  try {
    const result = await backupDatabase(url, {
      dir,
      recipient: readBackupPublicKey(config.publicKey),
      keep: config.keep,
    })
    return { at, ok: true, folder: dir, file: path.basename(result.file), bytes: result.bytes, reason: null }
  } catch (e) {
    return { at, ok: false, folder: dir, file: null, bytes: null, reason: failureReason(e) }
  }
}

/** Takes one backup and records its run and an audit entry; never throws. */
export async function runBackup(url: string, dir: string, config: BackupConfig): Promise<BackupRun> {
  const run = await takeBackup(url, dir, config)
  try {
    await backupStore.record(run)
  } catch (e) {
    process.stderr.write(`backup: could not record the run: ${errorText(e)}\n`)
  }
  if (run.ok) {
    await audit.record({
      actor: 'system',
      kind: 'system.backup_created',
      subject_type: 'system',
      summary: `Backed up the database to ${run.file ?? ''} in ${dir}`,
      detail: { folder: dir, file: run.file, bytes: run.bytes },
    })
  } else {
    process.stderr.write(`backup: failed: ${run.reason ?? ''}\n`)
    await audit.record({
      actor: 'system',
      kind: 'system.backup_failed',
      subject_type: 'system',
      summary: 'Database backup failed',
      detail: { folder: dir, error: run.reason },
    })
  }
  return run
}

async function newestBackupMs(dir: string): Promise<number | null> {
  const recorded = await backupStore.lastGood().catch(() => null)
  if (recorded !== null) {
    return Date.parse(recorded.at)
  }
  const newest = listBackups(dir).at(-1)
  return newest === undefined ? null : fs.statSync(path.join(dir, newest)).mtimeMs
}

async function scheduleBackups(url: string, config: BackupConfig): Promise<void> {
  const interval = config.intervalHours * HOUR_MS
  const run = () =>
    void backupFolder()
      .then(async (dir) => runBackup(url, dir, config))
      .catch((e: unknown) => {
        process.stderr.write(`backup: could not start a run: ${errorText(e)}\n`)
      })
  const delay = nextBackupDelay(await newestBackupMs(await backupFolder()), Date.now(), interval)
  setTimeout(() => {
    run()
    setInterval(run, interval).unref()
  }, delay).unref()
}

/** Backs up when the last good backup is older than the interval, then once per interval. */
export function startBackups(url: string, config: BackupConfig | null): void {
  if (config === null) {
    process.stdout.write('backup: off, SETI_BACKUP_PUBLIC_KEY is not set\n')
    return
  }
  readBackupPublicKey(config.publicKey)
  scheduleBackups(url, config).catch((e: unknown) => {
    process.stderr.write(`backup: could not schedule backups: ${errorText(e)}\n`)
  })
}
