/**
 * A kind a mod declared, recorded as `mod.<id>.<kind>`. Seti records only kinds an enabled mod
 * declares; past events keep theirs after the mod is gone, as retired kinds do.
 */
export type ModAuditKind = `mod.${string}.${string}`

/** What a mod did through the mod API is recorded as `mod:<id>`. */
export type ModActor = `mod:${string}`

export const modAuditKind = (mod: string, kind: string): ModAuditKind => `mod.${mod}.${kind}`

export const modActor = (mod: string): ModActor => `mod:${mod}`
