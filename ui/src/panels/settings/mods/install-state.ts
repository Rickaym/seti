import { formatBytes, type ModConsentLine, type ModPendingUpdate, type ModUpdateFile } from '@seti/shared'
import { RequestError } from '@/api'
import { refreshMods } from '@/hooks/useMods'
import { toast } from '@/lib/toast'

export type Bindings = Readonly<Record<string, string>>

export const kb = (bytes: number) => `${String(Math.max(1, Math.round(bytes / 1024)))} KB`

/** How a waiting version changes one file's size: new, removed, or before to after. */
export function fileChange(file: Pick<ModUpdateFile, 'before' | 'after'>): string {
  if (file.before === null) {
    return `new, ${formatBytes(file.after ?? 0)}`
  }
  return file.after === null
    ? `removed, was ${formatBytes(file.before)}`
    : `${formatBytes(file.before)} to ${formatBytes(file.after)}`
}

/** How many hidden or direction-changing characters a file has, in words. */
export const hiddenCount = (count: number) =>
  `${String(count)} hidden or direction-changing ${count === 1 ? 'character' : 'characters'}`

/** Every connection capability has a connection picked. */
export const allBound = (lines: readonly ModConsentLine[], bindings: Bindings) =>
  lines.every((line) => line.capability.name !== 'connection' || (bindings[line.capability.variable] ?? '') !== '')

/** The headline of a waiting update; every new version of a third-party mod waits for the user. */
export function pendingNote(pending: ModPendingUpdate): string {
  const older = pending.older ? ' (an older version)' : ''
  return pending.changes.length > 0
    ? `${pending.version}${older} asks for more and waits for you.`
    : `${pending.version}${older} waits for you.`
}

/**
 * When Seti refuses a review because another version waits now (409), says so and refreshes the
 * mods, so the card shows the new version and its key closes what was open for the old one.
 */
export function reviewMoved(e: unknown): void {
  if (e instanceof RequestError && e.status === 409) {
    toast.warning(e.message)
    refreshMods()
  }
}
