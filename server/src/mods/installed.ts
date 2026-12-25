import { isDeepStrictEqual } from 'node:util'
import { modCapability, type ModCapability } from '@seti/shared'
import { audit } from '../audit.js'
import { modDevMode } from '../store/mod-lifecycle.js'
import { modLogs } from '../store/mod-logic.js'
import { type StoredVersion, modGrants, modInstalls, modVersions, type ModInstallRow } from '../store/mod-packages.js'
import type { InstalledMod } from './host.js'
import { packageHash } from './package/hash.js'
import { SIGNATURE_FILE } from './package/signed.js'
import { mapReader, PackageProblem, readPackage } from './package/validate.js'

export const FILES_CHANGED = 'Its files changed since you installed it'

/** The grants as stored, each parsed again so a hand-edited row cannot widen anything. */
export async function storedGrants(
  modId: string,
): Promise<{ capabilities: ModCapability[]; connections: Map<number, string> }> {
  const rows = await modGrants.of(modId)
  const capabilities = rows.flatMap((row) => {
    const parsed = modCapability.safeParse(row.capability)
    return parsed.success ? [parsed.data] : []
  })
  const connections = new Map(rows.flatMap((row) => (row.connection_id === null ? [] : [[row.idx, row.connection_id]])))
  return { capabilities, connections }
}

/**
 * Why a third-party mod must not start: its stored files no longer hash to the version the user
 * approved. Seti never reloads quietly; it keeps the mod off, logs it and audits it.
 */
export async function pinProblem(modId: string, hash: string): Promise<string | null> {
  const [install, version] = await Promise.all([modInstalls.get(modId), modVersions.get(modId, hash)])
  let reason = FILES_CHANGED
  if (install?.current_hash === hash && version !== undefined && packageHash(version.files) === hash) {
    const issue = await storedSignatureProblem(version)
    if (issue === null) {
      return null
    }
    reason = issue
  }
  return recordRefusal(modId, hash, reason)
}

async function recordRefusal(modId: string, hash: string, reason: string) {
  await modLogs.system(modId, `Seti kept it off: ${reason.toLowerCase()}`, 'error')
  await audit.record({
    actor: 'system',
    kind: 'mod.files_changed',
    subject_type: 'mod',
    subject_id: modId,
    summary: `Kept the ${modId} mod off: ${reason}`,
    detail: { mod: modId, hash },
  })
  return reason
}

export async function installedMod(row: ModInstallRow): Promise<InstalledMod | null> {
  const version = await modVersions.get(row.mod_id, row.current_hash)
  if (version === undefined) {
    return null
  }
  // The host picks its registration ID before pinProblem, so verify this snapshot before adoption.
  const reason = packageHash(version.files) === row.current_hash ? await storedSignatureProblem(version) : FILES_CHANGED
  if (reason !== null) {
    await recordRefusal(row.mod_id, row.current_hash, reason)
    return null
  }
  const { capabilities } = await storedGrants(row.mod_id)
  return {
    manifest: version.manifest,
    installed: { hash: row.current_hash, grants: capabilities, dev: row.source_kind === 'dev' },
  }
}

/** Every installed third-party mod to host; dev mods only while Developer mode is on. */
export async function installedMods(): Promise<InstalledMod[]> {
  const devMode = await modDevMode.get()
  const rows = (await modInstalls.all()).filter((row) => devMode || row.source_kind !== 'dev')
  const found = await Promise.all(rows.map(installedMod))
  return found.filter((entry) => entry !== null)
}

/** Recheck publisher trust and the derived execution metadata on every activation and consent. */
export async function storedSignatureProblem(version: StoredVersion): Promise<string | null> {
  if (!version.files.has(SIGNATURE_FILE) && process.env.SETI_INTEGRATION_PUBLISHERS === undefined) {
    return null
  }
  try {
    const pkg = await readPackage(mapReader(version.files), new Set())
    if (
      pkg.hash !== version.hash ||
      pkg.manifest.id !== version.mod_id ||
      pkg.manifest.version !== version.version ||
      !isDeepStrictEqual(pkg.manifest, version.manifest) ||
      !isDeepStrictEqual(pkg.scriptHashes, version.script_hashes)
    ) {
      return 'Stored integration metadata no longer matches the verified package'
    }
    return null
  } catch (error) {
    return error instanceof PackageProblem ? error.message : 'Unable to verify the integration package'
  }
}
