import { z } from 'zod'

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
