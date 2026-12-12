import fs from 'node:fs'
import path from 'node:path'
import type { BackupHealth } from '@seti/shared'
import { audit } from './audit.js'
import { backupFolder, backupHealth } from './backup-health.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { OWNED_ROOTS } from './owned-dirs.js'
import { within } from './path-within.js'
import { backupStore } from './store/backup.js'

const realOrSelf = (target: string): string => {
  try {
    return fs.realpathSync(target)
  } catch {
    return target
  }
}

/** The owned root a folder lies in, whose clean-ups could remove backups put there; else null. */
function ownedRootOf(folder: string): string | null {
  for (const root of Object.values(OWNED_ROOTS)) {
    if (within(folder, root) || within(folder, realOrSelf(root))) {
      return root
    }
  }
  return null
}

function refuseOwned(folder: string): void {
  const root = ownedRootOf(folder)
  if (root !== null) {
    throw new HttpError(400, `${folder} is inside ${root}, which Seti cleans up; pick a folder of its own`)
  }
}

/**
 * Checks a backup folder: absolute, outside the folders Seti cleans up, made when missing (owner
 * only) and writable. Returns the normalised path; never removes anything.
 */
function checkBackupFolder(folder: string): string {
  if (!path.isAbsolute(folder)) {
    throw new HttpError(400, 'The backup folder must be an absolute path')
  }
  const target = path.resolve(folder)
  refuseOwned(target)
  try {
    fs.mkdirSync(target, { recursive: true, mode: 0o700 })
  } catch (e) {
    throw new HttpError(400, `Seti could not make ${target}: ${errorText(e)}`)
  }
  const real = fs.realpathSync(target)
  refuseOwned(real)
  if (!fs.statSync(real).isDirectory()) {
    throw new HttpError(400, `${target} is not a folder`)
  }
  try {
    fs.accessSync(real, fs.constants.W_OK | fs.constants.X_OK)
  } catch {
    throw new HttpError(400, `Seti cannot write to ${target}`)
  }
  return target
}

/** Points the next backups at another folder, audited; backups already made stay where they are. */
export async function updateBackupFolder(folder: string): Promise<BackupHealth> {
  const target = checkBackupFolder(folder)
  const from = await backupFolder()
  if (target !== from) {
    await backupStore.setFolder(target)
    await audit.record({
      actor: 'user',
      kind: 'system.backup_folder_changed',
      subject_type: 'system',
      summary: `Backups go to ${target} from the next run`,
      detail: { from, to: target },
    })
  }
  return backupHealth()
}
