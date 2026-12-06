import { z } from 'zod'

/** Why Seti answered a request in the user's place: Away was on, or nobody answered in time. */
export const ACK_REASONS = ['away', 'timed_out'] as const
export type AckReason = (typeof ACK_REASONS)[number]

/** What Seti did: denied, answered, shelved, let it expire, or allowed it once in Flow. */
export const ACK_OUTCOMES = ['denied', 'answered', 'shelved', 'expired', 'allowed'] as const
export type AckOutcome = (typeof ACK_OUTCOMES)[number]

/**
 * A request Seti answered for the user, waiting for them to acknowledge it. The same ask
 * answered again for the same reason counts on one row until it is acknowledged.
 */
export interface RequestAck {
  id: string
  task_id: string
  task_title: string
  reason: AckReason
  outcome: AckOutcome
  /** What the agent asked, in the request's plain words. */
  what: string
  /** How many times Seti answered this ask since the row was last acknowledged. */
  count: number
  first_at: string
  last_at: string
}

/** The rows that wait, newest first, and how many older ones the list leaves out. */
export interface RequestAcks {
  acks: RequestAck[]
  more: number
}

export const NO_ACKS: RequestAcks = { acks: [], more: 0 }

/** Acknowledges the rows named, every row of one agent, or every row. */
export const acknowledgeInput = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(500) }).strict(),
  z.object({ task_id: z.string().regex(/^[\w-]{1,100}$/) }).strict(),
  z.object({ all: z.literal(true) }).strict(),
])
export type AcknowledgeInput = z.infer<typeof acknowledgeInput>

/** The row a retry names. */
export const ackParams = z.object({ id: z.uuid() })

export interface AcknowledgeResult {
  acknowledged: number
}

/** The words an outcome shows with, as one word. */
export const ACK_OUTCOME_WORDS: Record<AckOutcome, string> = {
  denied: 'Denied',
  answered: 'Answered',
  shelved: 'Shelved',
  expired: 'Expired',
  allowed: 'Allowed once',
}

/** Why, as a few words after the outcome. */
export const ACK_REASON_WORDS: Record<AckReason, string> = {
  away: 'while you were away',
  timed_out: 'with no answer in time',
}
