import { z } from 'zod'
import { AUDIT_AREAS, type AuditArea } from './audit-areas.js'
import { AUDIT_KINDS, type AuditKind } from './audit-kinds.js'

export const AUDIT_ACTORS = ['user', 'agent', 'system'] as const
export type AuditActor = (typeof AUDIT_ACTORS)[number]

/** Who the audit log filters by: an actor, or `mod` for every `mod:<id>`. */
export const AUDIT_ACTOR_FILTERS = ['user', 'agent', 'mod', 'system'] as const
export type AuditActorFilter = (typeof AUDIT_ACTOR_FILTERS)[number]

export { AUDIT_AREAS, type AuditArea } from './audit-areas.js'
export { AUDIT_KINDS, type AuditKind } from './audit-kinds.js'

export const AUDIT_SUBJECT_TYPES = [
  'task',
  'repo',
  'context_file',
  'context_pack',
  'knowledge_note',
  'mcp_server',
  'plugin',
  'shared_tool',
  'credential_profile',
  'connection',
  'pr',
  'account',
  'ea',
  'team',
  'workspace',
  'mod',
  'system',
] as const
export type AuditSubjectType = (typeof AUDIT_SUBJECT_TYPES)[number]

export type AuditDetailValue = string | number | boolean | null | string[]
export type AuditDetail = Record<string, AuditDetailValue>

/**
 * Values only past events carry: routines, stale folders before orphans replaced them, and the
 * dream tidy before Storage's nightly clean replaced it.
 */
type RetiredKind =
  | `routine.${string}`
  | 'seti.routine_updated'
  | 'system.stale_folders_deleted'
  | 'dream.proposed'
  | 'dream.cleaned'
  | 'dream.trashed'

/**
 * A kind a mod declared, recorded as `mod.<id>.<kind>`. Seti records only kinds an enabled mod
 * declares; past events keep theirs after the mod is gone, as retired kinds do.
 */
export type ModAuditKind = `mod.${string}.${string}`

/** What a mod did through the mod API is recorded as `mod:<id>`. */
export type ModActor = `mod:${string}`

export const modAuditKind = (mod: string, kind: string): ModAuditKind => `mod.${mod}.${kind}`

export const modActor = (mod: string): ModActor => `mod:${mod}`

export interface AuditEvent {
  id: number
  at: string
  actor: AuditActor | 'routine' | ModActor
  kind: AuditKind | ModAuditKind | RetiredKind
  subject_type: AuditSubjectType | 'routine'
  subject_id: string | null
  summary: string
  detail: AuditDetail
}

export interface AuditPage {
  events: AuditEvent[]
  /** Pass as `before` to load the next older page; null when there is none. */
  next_before: number | null
}

export const AUDIT_PAGE_MAX = 200

export const auditArea = (kind: AuditKind | ModAuditKind): AuditArea => kind.slice(0, kind.indexOf('.')) as AuditArea

/** `kind` takes an area such as `task`, a kind such as `task.created`, or `mod.<id>.<kind>`. */
export const auditQuery = z.object({
  kind: z
    .union([z.enum([...AUDIT_AREAS, ...AUDIT_KINDS]), z.string().regex(/^mod\.[a-z0-9-]+\.[a-z0-9_-]+$/)])
    .optional(),
  actor: z.enum(AUDIT_ACTOR_FILTERS).optional(),
  q: z.string().trim().max(200).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).default(50),
})
export type AuditQuery = z.output<typeof auditQuery>
