import { z } from 'zod'

/**
 * What kind of friction a signature records. Every kind is found mechanically from records Seti
 * already holds; `rule_candidate` is worked out when the ledger is read, from approvals.
 */
export const FRICTION_KINDS = [
  'bad_args',
  'repeat_failure',
  'refusal',
  'permission',
  'rule_candidate',
  'classifier',
  'denied',
  'interrupted',
  'restart',
  'limit_wait',
  'loop',
  'turn_error',
  'search_run',
  'correction',
] as const
export type FrictionKind = (typeof FRICTION_KINDS)[number]

export const FRICTION_REFUSALS = ['host', 'write_held', 'api_key', 'sign_in'] as const
export const FRICTION_OUTCOMES = ['approved', 'denied', 'timed_out'] as const
export const FRICTION_AFTER_TIMEOUT = ['asked_again', 'turn_ended', 'carried_on'] as const

/**
 * The structured parts of a signature: an error's issue code, argument path, limit, HTTP status
 * and exit code, the argument keys that changed, a command's leading words, a refused host and
 * port, a request's outcome. Never an argument value, a message or an error's text.
 */
export interface FrictionFields {
  code?: string
  path?: string
  limit?: number
  http?: number
  exit?: number
  changed?: string[]
  prefix?: string
  refusal?: (typeof FRICTION_REFUSALS)[number]
  host?: string
  port?: number
  outcome?: (typeof FRICTION_OUTCOMES)[number]
  then?: (typeof FRICTION_AFTER_TIMEOUT)[number]
  ending?: string
  limit_kind?: 'plan' | 'burst'
  signal?: 'interrupt' | 'restated'
  /** Why Seti turned a call down with no request: the user was away. */
  reason?: 'away'
}

/** A record in the agent's transcript that shows one occurrence: the message id and its time. */
export interface FrictionRef {
  id: number
  at: string
}

/** A signature's totals over the window read: occurrences, calls and minutes it cost, by day. */
export interface FrictionTotals {
  count: number
  calls: number
  seconds: number
  /** Days it was seen on. */
  days: number
  first_at: string
  last_at: string
  /** Occurrences per day over the window, oldest first. */
  trend: number[]
}

/** One signature of one agent: what it is, in plain words, and where it shows. */
export interface FrictionPattern extends FrictionTotals {
  kind: FrictionKind
  tool: string | null
  fields: FrictionFields
  label: string
  /** Over the case thresholds: twice on two days, or in several agents in a week. */
  case: boolean
  /** Other agents that hit the same signature in the window; a count, never who. */
  others: number
  refs: FrictionRef[]
}

/** One signature across the fleet: counts and agents, never a record or an agent's name. */
export interface FrictionFleetPattern extends FrictionTotals {
  kind: FrictionKind
  tool: string | null
  fields: FrictionFields
  label: string
  case: boolean
  agents: number
}

export interface FrictionAgent {
  task_id: string
  title: string
  count: number
  calls: number
  seconds: number
  patterns: FrictionPattern[]
}

/** The friction ledger over the last `days`, for one agent or every agent and the fleet. */
export interface FrictionLedger {
  days: number
  /** When the ledger was last brought up to date; null before its first build. */
  built_at: string | null
  /** A build of every agent runs now; reading again once it ends shows what it found. */
  building: boolean
  /** Each day of the window, oldest first, as the trends count them. */
  dates: string[]
  fleet: FrictionFleetPattern[]
  agents: FrictionAgent[]
}

export const FRICTION_DAYS_MAX = 30

export const frictionQuery = z.strictObject({
  task: z.string().trim().min(1).max(64).optional(),
  days: z.coerce.number().int().min(1).max(FRICTION_DAYS_MAX).default(14),
})
export type FrictionQuery = z.input<typeof frictionQuery>

const SUBJECTS: Record<FrictionKind, string> = {
  bad_args: 'arguments fixed on retry',
  repeat_failure: 'the same failing call repeated',
  refusal: 'refused',
  permission: 'asked the user',
  rule_candidate: 'approved again and again, a rule candidate',
  classifier: 'denied by the classifier',
  denied: 'denied by a rule or hook',
  interrupted: 'turn interrupted',
  restart: 'turn cut by a restart and resumed',
  limit_wait: 'waited for a usage limit',
  loop: 'identical calls repeated in one turn',
  turn_error: 'turn ended in error',
  search_run: 'long run of reads and searches before the first edit',
  correction: 'owner corrected a turn',
}

const REFUSALS: Record<(typeof FRICTION_REFUSALS)[number], string> = {
  host: 'Sandbox refused',
  write_held: 'Write held on',
  api_key: 'Key blocked on',
  sign_in: 'Sign-in needed for',
}

const SIGNALS = { interrupt: 'stopped it with a new message', restated: 'sent it again' } as const

const words = (text: string) => text.replaceAll('_', ' ')

const part = <T>(value: T | undefined, render: (value: T) => string): string[] =>
  value === undefined ? [] : [render(value)]

function detail(fields: FrictionFields): string {
  const parts = [
    ...part(fields.changed, (keys) => `changed ${keys.join(', ')}`),
    ...part(fields.code, (code) => `code ${code}`),
    ...part(fields.path, (path) => `path ${path}`),
    ...part(fields.limit, (limit) => `limit ${String(limit)}`),
    ...part(fields.http, (status) => `HTTP ${String(status)}`),
    ...part(fields.exit, (code) => `exit ${String(code)}`),
    ...part(fields.ending, words),
    ...part(fields.outcome, words),
    ...part(fields.then, (then) => `then ${words(then)}`),
    ...part(fields.limit_kind, (kind) => `${kind} limit`),
    ...part(fields.signal, (signal) => SIGNALS[signal]),
  ]
  return parts.length === 0 ? '' : ` (${parts.join('; ')})`
}

/** A signature in plain words, built only from its structured parts. */
export function frictionLabel(kind: FrictionKind, tool: string | null, fields: FrictionFields): string {
  if (kind === 'refusal' && fields.refusal === 'sign_in') {
    return `${REFUSALS.sign_in} ${tool ?? 'an MCP server'}`
  }
  if (kind === 'refusal' && fields.refusal !== undefined) {
    const port = fields.port === undefined ? '' : `:${String(fields.port)}`
    return `${REFUSALS[fields.refusal]} ${fields.host ?? 'a host'}${port}`
  }
  const who = [tool, fields.prefix].filter((one) => one !== null && one !== undefined).join(' ')
  const lead = who === '' ? '' : `${who}: `
  const subject = kind === 'denied' && fields.reason === 'away' ? 'denied while the user was away' : SUBJECTS[kind]
  return `${lead}${subject}${detail(fields)}`
}
