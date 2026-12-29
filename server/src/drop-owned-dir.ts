import { errorText } from './error-text.js'
import { removeOwnedDir, type OwnedRoot } from './owned-dirs.js'

/** Folders already reported as left in place, so a sweep that meets one again stays quiet. */
const reported = new Set<string>()

/** A reason with the folder unnamed and cut at any path in it, since a folder's inside is private. */
export function withoutPaths(dir: string, reason: string): string {
  const unnamed = reason.replaceAll(dir, 'the folder')
  const at = unnamed.search(/['"]?\//)
  return (at === -1 ? unnamed : unnamed.slice(0, at)).trim()
}

/** Logs once per folder that it stayed, with its kind and the reason. */
export function reportKept(dir: string, root: OwnedRoot, reason: string): void {
  if (!reported.has(dir)) {
    reported.add(dir)
    process.stderr.write(`folders: a ${root} folder stays: ${withoutPaths(dir, reason)}\n`)
  }
}

/**
 * Removes a folder for a caller that carries on either way: answers whether it went, and logs why
 * it stayed when it did not. It never throws, so a clean-up cannot hide the error before it.
 */
export async function dropOwnedDir(dir: string, root: OwnedRoot): Promise<boolean> {
  const reason = await removeOwnedDir(dir, root, []).catch(errorText)
  if (reason !== null) {
    reportKept(dir, root, reason)
    return false
  }
  reported.delete(dir)
  return true
}
