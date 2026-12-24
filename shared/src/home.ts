import { z } from 'zod'
import { lenientArray, orDefault, type ResponseSchema } from './lenient.js'

/** The days the shipping metrics count back over, today included, in the reader's timezone. */
export const HOME_DAYS = { week: 7, month: 30 } as const

/** The latest merged PRs the metrics list, newest first. */
export const HOME_RECENT_LIMIT = 6

function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export const homeQuery = z.object({
  /** The IANA timezone that days are counted in; left out, the Seti host's. */
  zone: z.string().trim().min(1).max(64).refine(knownZone, 'Unknown timezone').optional(),
})
export type HomeQuery = z.infer<typeof homeQuery>

/** What an agent did over the week and the month: PRs merged, turns, cost and time running. */
export interface HomeTally {
  merged_7d: number
  merged_30d: number
  turns_7d: number
  turns_30d: number
  cost_7d_usd: number
  cost_30d_usd: number
  /** Time its turns ran, as each turn reported it. */
  run_ms_7d: number
  run_ms_30d: number
}

export interface HomeAgentStats extends HomeTally {
  task_id: string
}

/** One day in the reader's timezone: PRs merged, and the turns run with their cost and time. */
export interface HomeDay {
  /** `YYYY-MM-DD`. */
  day: string
  merged: number
  turns: number
  cost_usd: number
  run_ms: number
}

/** A PR that merged in the last 30 days, with the agents it was linked to. */
export interface HomeMerge {
  pr_url: string
  /** When Seti's PR poll first saw it merged. */
  merged_at: string
  task_ids: string[]
}

/** What wakes agents on Home's graph: a channel by its source, a followed thread or a desk. */
export const HOME_SOURCE_KINDS = ['webhook', 'poller', 'reminder', 'thread', 'desk'] as const
export type HomeSourceKind = (typeof HOME_SOURCE_KINDS)[number]

/** A source that reached an agent this recently draws its line to the agent as live. */
export const HOME_SOURCE_LIVE_MS = 5 * 60_000

/** An agent a source wakes; `live` while it reached the agent within `HOME_SOURCE_LIVE_MS`. */
export interface HomeSourceWake {
  task_id: string
  live: boolean
}

/** A channel agents subscribe to, a thread they follow or a desk that is on; names and counts. */
export interface HomeSource {
  /** `channel:<id>`, `thread:<first follow id>` or `desk:<task id>`; never a chat's own id. */
  id: string
  kind: HomeSourceKind
  /** The service a thread lives in, such as slack, or a webhook sender's brand mark; else null. */
  service: string | null
  /** The generic name, such as `#deploys thread` or `WhatsApp group`, which names no person. */
  name: string
  /**
   * A followed Gmail thread's subject or WhatsApp group's name (THR-17), only for the user's own
   * read; null for a direct chat, for other readers and while Seti knows none.
   */
  title: string | null
  /** The channel to open on the Channels page; null for a thread or a desk. */
  channel_id: string | null
  wakes: HomeSourceWake[]
  /** When it last reached any agent it wakes; null when it never has. */
  last_fired_at: string | null
  /** How often it reached an agent in the last 24 hours. */
  fired_24h: number
}

/** A tool call an agent or one of its subagents runs right now. */
export interface HomeLiveCall {
  task_id: string
  tool: string
  /** The Agent call of the subagent that runs it; null for the agent itself. */
  subagent: string | null
  since: string
}

export interface HomeSummary {
  zone: string
  /** Every agent together; a PR linked to two agents counts once. */
  totals: HomeTally
  /** Days in a row, ending today or yesterday, with at least one PR merged. */
  streak_days: number
  /** The last 30 days, oldest first. */
  days: HomeDay[]
  /** Agents with turns or merged PRs in the last 30 days, archived ones included. */
  agents: HomeAgentStats[]
  /** The latest merges, newest first, up to `HOME_RECENT_LIMIT`. */
  recent: HomeMerge[]
  live: HomeLiveCall[]
  /** Channels, followed threads and desks that wake agents, by name. */
  sources: HomeSource[]
}

const count = (label: string) => orDefault(label, z.number().nonnegative(), 0)

const tallyFields = {
  merged_7d: count('merged_7d'),
  merged_30d: count('merged_30d'),
  turns_7d: count('turns_7d'),
  turns_30d: count('turns_30d'),
  cost_7d_usd: count('cost_7d_usd'),
  cost_30d_usd: count('cost_30d_usd'),
  run_ms_7d: count('run_ms_7d'),
  run_ms_30d: count('run_ms_30d'),
}

const EMPTY_TALLY: HomeTally = {
  merged_7d: 0,
  merged_30d: 0,
  turns_7d: 0,
  turns_30d: 0,
  cost_7d_usd: 0,
  cost_30d_usd: 0,
  run_ms_7d: 0,
  run_ms_30d: 0,
}

const homeDay = z.object({
  day: z.string(),
  merged: count('merged'),
  turns: count('turns'),
  cost_usd: count('cost_usd'),
  run_ms: count('run_ms'),
})

const homeSource = z.object({
  id: z.string(),
  kind: z.enum(HOME_SOURCE_KINDS),
  service: orDefault('source service', z.string().nullable(), null),
  name: z.string(),
  title: orDefault('source title', z.string().nullable(), null),
  channel_id: orDefault('source channel', z.string().nullable(), null),
  wakes: lenientArray('source wake', z.object({ task_id: z.string(), live: z.boolean() })),
  last_fired_at: orDefault('source fired', z.string().nullable(), null),
  fired_24h: count('fired_24h'),
})

const homeMerge = z.object({ pr_url: z.string(), merged_at: z.string(), task_ids: z.array(z.string()) })

/** The Home page reads `GET /api/home` with this, keeping what parses when a field drifts. */
export const homeSummarySchema: ResponseSchema<HomeSummary> = z.object({
  zone: z.string(),
  totals: orDefault('home totals', z.object(tallyFields), EMPTY_TALLY),
  streak_days: count('streak_days'),
  days: lenientArray('home day', homeDay),
  agents: lenientArray('home agent', z.object({ task_id: z.string(), ...tallyFields })),
  recent: lenientArray('home merge', homeMerge),
  live: lenientArray(
    'live call',
    z.object({
      task_id: z.string(),
      tool: z.string(),
      subagent: orDefault('live subagent', z.string().nullable(), null),
      since: z.string(),
    }),
  ),
  sources: lenientArray('home source', homeSource),
})
