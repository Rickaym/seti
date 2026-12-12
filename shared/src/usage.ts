import { z } from 'zod'
import { usageWindows, type UsageWindow } from './account.js'
import { lenientArray, orDefault, type ResponseSchema } from './lenient.js'

/** What a counted name is: a runtime's tool, an MCP tool, a Seti tool, a skill or a command. */
export const USAGE_KINDS = ['builtin', 'mcp', 'seti', 'skill', 'command'] as const
export type UsageKind = (typeof USAGE_KINDS)[number]

/** The ranges the page offers, in days ending today (UTC). */
export const USAGE_RANGES = ['7', '30', '90'] as const

/** The longest custom range, as long as the roll-up keeps. */
export const USAGE_RETENTION_DAYS = 365

const DAY_MS = 24 * 60 * 60 * 1000
const isoDay = z.iso.date()
const ID = /^[\w-]{1,64}$/

/** A usage read: the active workspace or `all`, a range of days, and optionally one agent. */
export const usageQuery = z
  .object({
    workspace: z.union([z.literal('all'), z.string().regex(ID)]),
    days: z.enum(USAGE_RANGES).optional(),
    from: isoDay.optional(),
    to: isoDay.optional(),
    agent: z.string().regex(ID).optional(),
  })
  .refine((query) => (query.days === undefined) !== (query.from === undefined || query.to === undefined), {
    message: 'Give days, or both from and to',
  })
  .refine(
    ({ from, to }) =>
      from === undefined ||
      to === undefined ||
      (from <= to && Date.parse(to) - Date.parse(from) < USAGE_RETENTION_DAYS * DAY_MS),
    { message: `from comes before to, at most ${String(USAGE_RETENTION_DAYS)} days apart` },
  )
export type UsageQuery = z.infer<typeof usageQuery>

/** The counts of one name over the range. */
export interface UsageRow {
  kind: UsageKind
  name: string
  calls: number
  errors: number
  /** Permission asks the user (or the EA on the user's word) answered, and how many denied. */
  asks: number
  asks_denied: number
  /** Calls Seti's guards or rules refused without asking anyone. */
  refused: number
  agents: number
}

export interface UsageServer {
  server: string
  calls: number
  errors: number
  asks: number
  agents: number
  tools: UsageRow[]
}

/** A skill by how it started: the agent called it, or the user typed it as a command. */
export interface UsageSkill {
  name: string
  by_agent: number
  by_user: number
  agents: number
}

export interface UsageAgent {
  task_id: string
  /** The name the agent had when its calls were counted, so deleted agents still read. */
  agent: string
  workspace_id: string
  runtime: string
  calls: number
  errors: number
  active_days: number
}

export interface UsageReport {
  from: string
  to: string
  /** Older transcripts are still being counted, so earlier days may grow. */
  backfilling: boolean
  calls: number
  errors: number
  /** Calls per day over the range, oldest first, zero-filled. */
  daily: number[]
  /** Calls per UTC hour of the day, 0 to 23. */
  hours: number[]
  tools: UsageRow[]
  servers: UsageServer[]
  seti: UsageRow[]
  skills: UsageSkill[]
  agents: UsageAgent[]
  /** Every name the user answered a permission ask for, the most asks first. */
  asks: UsageRow[]
}

/** The runtimes whose accounts have limits to list; `endpoint` is a custom endpoint's key. */
export const LIMIT_RUNTIMES = ['claude', 'codex', 'gemini', 'endpoint'] as const
export type LimitRuntime = (typeof LIMIT_RUNTIMES)[number]

/**
 * Where a reading came from: Claude Code's usage API, agents' rate limit events, both, or the
 * last reading kept from when the login was in use.
 */
export const LIMIT_SOURCES = ['usage_api', 'task_stream', 'mixed', 'kept'] as const
export type LimitSource = (typeof LIMIT_SOURCES)[number]

/**
 * One account agents sign in with and its plan limits. The label is safe to show: a saved
 * login's name, a masked email, a connection's or endpoint's name; never a token or key.
 */
export interface AccountLimit {
  /** Stable and opaque: the same account seen through several agents or sandboxes is one key. */
  key: string
  runtime: LimitRuntime
  label: string
  /** The plan, the masked email or the kind of key, when there is one. */
  detail: string | null
  /** For a Claude login: whether Claude Code on this machine uses it now. */
  in_use: boolean
  /** The saved Claude login it is; null for any other account. */
  login_id: string | null
  /** Empty when the runtime reports no limits for the account; `note` says why. */
  windows: UsageWindow[]
  source: LimitSource | null
  /** When the windows were read; null when they never were. */
  read_at: string | null
  /** A plain reason when no windows are read, or where an older reading comes from. */
  note: string | null
  /** The agents not archived that sign in with it, at most `AGENTS_LISTED` of them. */
  agents: { id: string; title: string }[]
  agent_count: number
}

export const AGENTS_LISTED = 20

/** The key of the stored Claude token that signs sandboxed agents in. */
export const CLAUDE_TOKEN_ACCOUNT = 'claude:token'

/** Every account agents sign in with, those nearest a limit first. */
export interface AccountLimits {
  accounts: AccountLimit[]
  /** When Seti last asked the providers; each reading says when it was read. */
  checked_at: string | null
  /** After a failed read, the earliest time a Refresh asks the provider again. */
  retry_at: string | null
}

export const accountLimitsRefreshInput = z.object({}).strict()

const limitAgent = z.object({ id: z.string(), title: z.string() })

const accountLimitSchema = z.object({
  key: z.string(),
  runtime: z.enum(LIMIT_RUNTIMES),
  label: z.string(),
  detail: orDefault('account detail', z.string().nullable(), null),
  in_use: orDefault('account in use', z.boolean(), false),
  login_id: orDefault('saved login', z.string().nullable(), null),
  windows: usageWindows,
  source: orDefault('reading source', z.enum(LIMIT_SOURCES).nullable(), null),
  read_at: orDefault('reading time', z.string().nullable(), null),
  note: orDefault('account note', z.string().nullable(), null),
  agents: lenientArray('account agent', limitAgent),
  agent_count: orDefault('account agents', z.number(), 0),
})

export const accountLimitsSchema = z.object({
  accounts: lenientArray('account', accountLimitSchema),
  checked_at: orDefault('checked_at', z.string().nullable(), null),
  retry_at: orDefault('retry_at', z.string().nullable(), null),
}) satisfies ResponseSchema<AccountLimits>

/** The fullest window of an account, or null when it reports none with a value. */
export function tightestWindow(windows: readonly UsageWindow[]): UsageWindow | null {
  return windows.reduce<UsageWindow | null>(
    (top, w) => (w.utilization !== null && (top === null || w.utilization > (top.utilization ?? 0)) ? w : top),
    null,
  )
}
