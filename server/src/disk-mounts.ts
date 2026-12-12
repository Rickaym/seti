import fs from 'node:fs'
import type { DiskHold } from '@seti/shared'
import { SCRATCH_ROOT, SETI_HOME } from './config.js'
import { diskStore } from './store/disk.js'

/** One disk Seti uses, read through a folder on it, with what it holds. */
export interface Mount {
  path: string
  holds: DiskHold[]
  dev: number
}

let postgresDir: { dir: string | null } | null = null

/** The disks holding Seti's data, the work root and PostgreSQL's data, one entry per device. */
export async function diskMounts(): Promise<Mount[]> {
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
