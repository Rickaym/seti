import { z } from 'zod'
import { lenientArray, orDefault, type ResponseSchema } from './lenient.js'
import { PERMISSION_BEHAVIORS, requestPrsSchema, type PermissionBehavior, type RequestPr } from './permissions.js'
import { requestPlainSchema, type RequestPlain } from './request-plain.js'

/**
 * How a call an Audit rule let run ended: it runs, it ended well, it failed, it was stopped
 * before it ran, or Seti did not see its end.
 */
export const AUDITED_STATES = ['running', 'done', 'failed', 'stopped', 'unknown'] as const
export type AuditedState = (typeof AUDITED_STATES)[number]

/** A call an Audit rule let run, saved for the user to look over. */
export interface AuditedCall {
  id: string
  /** The agent that made it; null once the agent was deleted. */
  task_id: string | null
  /** The agent's title when it made the call. */
  task_title: string
  tool_name: string
  /** The runtime's id of the call, which finds it in the transcript; null where none is given. */
  call_id: string | null
  /** The message of the transcript that holds the call; null where Seti does not know it. */
  message_id: number | null
  /** One line of what the call does, such as its command. */
  summary: string
  /** The call in plain words, where Seti accounts for it. */
  plain: RequestPlain | null
  /** The pull requests the call names. */
  prs: RequestPr[]
  /** The branch a merge goes into, as GitHub said when it ran; null for any other call. */
  branch: string | null
  /** The call's input with secrets redacted, cut to a size the page can show. */
  input: string
  /** The Audit rule that let it run. */
  rule: string
  /** Whether that rule is for every agent. */
  rule_global: boolean
  /** What the same rule does now; null when the user removed it. */
  rule_now: PermissionBehavior | null
  state: AuditedState
  created_at: string
  ended_at: string | null
  /** When the user marked it seen; null while it waits to be looked over. */
  seen_at: string | null
}

/** The newest first, with how many wait to be looked over and whether older ones are left out. */
export interface AuditedCalls {
  calls: AuditedCall[]
  unseen: number
  more: boolean
}

/** How many calls one list shows at most; the audit log keeps them all. */
export const AUDITED_LIST_MAX = 300

export const auditedCallsQuery = z.object({
  /** Lists the calls already marked seen too. */
  seen: z.stringbool().default(false),
  limit: z.coerce.number().int().min(1).max(AUDITED_LIST_MAX).default(50),
})
export type AuditedCallsQuery = z.output<typeof auditedCallsQuery>

/** Marks the named calls seen, or every one up to and including `through`, the newest one shown. */
export const auditedSeenInput = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict(),
  z.object({ through: z.uuid() }).strict(),
])
export type AuditedSeenInput = z.infer<typeof auditedSeenInput>

export const auditedCallParams = z.object({ call_id: z.uuid() })

const maybeText = (label: string) => orDefault(label, z.string().nullable(), null)

export const auditedCallSchema = z.object({
  id: z.string(),
  task_id: maybeText('task_id'),
  task_title: orDefault('task_title', z.string(), ''),
  tool_name: orDefault('tool_name', z.string(), 'tool'),
  call_id: maybeText('call_id'),
  message_id: orDefault('message_id', z.number().nullable(), null),
  summary: orDefault('summary', z.string(), ''),
  plain: orDefault<RequestPlain | null>('plain', requestPlainSchema.nullable(), null),
  prs: orDefault('prs', requestPrsSchema, []),
  branch: maybeText('branch'),
  input: orDefault('input', z.string(), ''),
  rule: orDefault('rule', z.string(), ''),
  rule_global: orDefault('rule_global', z.boolean(), true),
  rule_now: orDefault<PermissionBehavior | null>('rule_now', z.enum(PERMISSION_BEHAVIORS).nullable(), null),
  state: orDefault<AuditedState>('state', z.enum(AUDITED_STATES), 'unknown'),
  created_at: z.string(),
  ended_at: maybeText('ended_at'),
  seen_at: maybeText('seen_at'),
}) satisfies ResponseSchema<AuditedCall>

export const auditedCallsSchema = z.object({
  calls: lenientArray('audited call', auditedCallSchema),
  unseen: orDefault('unseen', z.number(), 0),
  more: orDefault('more', z.boolean(), false),
}) satisfies ResponseSchema<AuditedCalls>

export const auditedSeenSchema = z.object({ seen: orDefault('seen', z.number(), 0) })
export type AuditedSeen = z.infer<typeof auditedSeenSchema>
