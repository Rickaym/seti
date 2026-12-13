import { modDocFiles, modManifest, type ModFileDiff, type ModUpdateChangelog } from '@seti/shared'
import { HttpError } from '../http.js'
import { markHidden } from '../policy/plain-message.js'
import { modInstalls, modVersions, type StoredVersion } from '../store/mod-packages.js'
import { requireUserConsent } from './consent-guard.js'
import { changedFiles, fileDiff } from './file-diff.js'
import { textOf } from './package/files.js'
import { packageHash } from './package/hash.js'

/** A kept version whose stored files still hash to what Seti pinned; never read from disk again. */
async function pinned(modId: string, hash: string): Promise<StoredVersion> {
  const version = await modVersions.get(modId, hash)
  if (version === undefined) {
    throw new HttpError(404, 'Seti no longer has that version; check the package again')
  }
  if (packageHash(version.files) !== hash) {
    throw new HttpError(409, 'Its files changed since Seti checked them; check the package again')
  }
  return version
}

/** The running and the waiting version of an install, for the user alone. */
async function bothVersions(modId: string): Promise<{ current: StoredVersion; pending: StoredVersion }> {
  await requireUserConsent({ stepUp: false })
  const install = await modInstalls.get(modId)
  if (install === undefined || install.pending_hash === null) {
    throw new HttpError(404, `${modId} has no update waiting`)
  }
  const [current, pending] = await Promise.all([
    pinned(modId, install.current_hash),
    pinned(modId, install.pending_hash),
  ])
  return { current, pending }
}

/** One changed file of the waiting version against the running one; `path` must be listed. */
export async function updateDiff(modId: string, path: string): Promise<ModFileDiff> {
  const { current, pending } = await bothVersions(modId)
  if (!changedFiles(current.files, pending.files).some((file) => file.path === path)) {
    throw new HttpError(404, 'The update does not change a file by that name')
  }
  return fileDiff(path, current.files.get(path), pending.files.get(path))
}

/** The waiting version's changelog as text, hidden characters marked; the author's own words. */
export async function updateChangelog(modId: string): Promise<ModUpdateChangelog> {
  const { pending } = await bothVersions(modId)
  const manifest = modManifest.safeParse(pending.manifest)
  const bytes = manifest.success ? pending.files.get(modDocFiles(manifest.data).changelog) : undefined
  const text = bytes === undefined ? null : textOf(bytes)
  if (text === null || text.trim() === '') {
    return { text: null, hidden: 0 }
  }
  return markHidden(text)
}
