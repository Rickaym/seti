import { z } from 'zod'

/** One backup run: where it went and how big it was, or the plain reason it failed. */
export interface BackupRun {
  at: string
  ok: boolean
  /** The folder the run wrote to. */
  folder: string
  /** The backup's file name in that folder; null for a failed run. */
  file: string | null
  bytes: number | null
  /** Why the run failed, in plain words; null for a good run. */
  reason: string | null
}

/**
 * Off without a backup key; waiting before the first backup, for one interval; ok with a recent
 * good backup on another disk; warning otherwise, with the reasons.
 */
export type BackupLevel = 'off' | 'waiting' | 'ok' | 'warning'

export interface BackupHealth {
  level: BackupLevel
  /** The folder the next backup goes to. */
  folder: string
  /** Hours between backups. */
  interval_hours: number
  last_good: BackupRun | null
  last_run: BackupRun | null
  /** Whether the folder is on the same filesystem as the database it protects. */
  same_disk: boolean
  /** Each warning in plain words; empty unless the level is warning. */
  reasons: string[]
  /**
   * Whether the warning is an alarm the sidebar raises: the last run failed, or no good backup is
   * newer than two intervals. A shared disk alone is advice, which Storage and doctor list.
   */
  alarm: boolean
}

export const BACKUP_OFF: BackupHealth = Object.freeze({
  level: 'off',
  folder: '',
  interval_hours: 24,
  last_good: null,
  last_run: null,
  same_disk: false,
  reasons: [],
  alarm: false,
})

/** The words for a folder on the database's own disk, which a disk failure takes with it. */
export const SAME_DISK_REASON = 'The backup folder is on the same disk as the data'

const printable = (text: string): boolean => {
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at)
    if (code < 0x20 || code === 0x7f) {
      return false
    }
  }
  return true
}

export const backupFolderInput = z.object({
  folder: z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .refine((folder) => folder.startsWith('/'), 'The folder must be an absolute path, starting with /')
    .refine(printable, 'The folder must not hold control characters'),
})
