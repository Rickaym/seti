import type { ModConsentLine, ModPendingUpdate } from '@seti/shared'

export type Bindings = Readonly<Record<string, string>>

export const kb = (bytes: number) => `${String(Math.max(1, Math.round(bytes / 1024)))} KB`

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
