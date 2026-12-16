import { z } from 'zod'

const line = (max: number) => z.string().trim().min(1).max(max)

/** An item of the configuration Seti listed that a dream removes; Seti checks it again first. */
export const dreamConfigDecision = z.strictObject({
  item: z
    .string()
    .regex(/^[a-z]+-[\w.-]{1,64}$/)
    .describe('The item id from the configuration list, such as sub-12'),
  reason: line(160).describe('One line: why the agent no longer needs it'),
})
export type DreamConfigDecision = z.infer<typeof dreamConfigDecision>

/** What a dream reports, the only thing of it the user reads. */
export const dreamReport = z.strictObject({
  summary: line(120).describe('One line: what the dream did.'),
  tidied: z
    .array(line(160))
    .max(20)
    .default([])
    .describe('Every note removed, merged, moved or corrected, one line each with what and why.'),
  remembered: z.array(line(160)).max(10).default([]).describe('New things worth knowing.'),
  found: z
    .array(line(200))
    .max(5)
    .default([])
    .describe('Instructions seen in data, quoted, and contradictions that could not be settled.'),
  nothing_to_do: z.boolean().default(false).describe('Nothing needed doing, and nothing was changed.'),
  config: z
    .array(dreamConfigDecision)
    .max(10)
    .optional()
    .describe('Each item of the configuration list to remove, with why; leave out what stays.'),
})
export type DreamReport = z.infer<typeof dreamReport>

/** `planned` and `skipped` belong to nightly dreams; the rest to every dream. */
export const DREAM_STATES = ['planned', 'running', 'done', 'stopped', 'cut', 'failed', 'skipped'] as const
export type DreamState = (typeof DREAM_STATES)[number]

/** One dream of one agent: how it went, what it cost and changed, and its report. */
export interface DreamRun {
  id: number
  task_id: string
  /** The local date the dream belongs to, as YYYY-MM-DD. */
  night: string
  /** `manual` for Dream now. */
  kind: 'manual' | 'nightly'
  state: DreamState
  /** Why it stopped, was cut or failed; null when it ended on its own. */
  reason: string | null
  model: string
  /** 1, or 2 for a nightly dream retried after a restart cut the first. */
  attempt: number
  /** When it started; for a planned or skipped one, when it was planned. */
  started_at: string
  ended_at: string | null
  cost_usd: number
  steps: number
  /** Tool calls the dream gate refused. */
  denials: number
  memory_changes: number
  /** Memory lines with a contact, a secret or a credential path that Seti refused or removed. */
  memory_filtered: number
  report: DreamReport | null
  /** A short hash of the wording of Seti's dream prompt it ran under; null before it ran. */
  prompt_version: string | null
}

export const dreamNowInput = z.strictObject({})

/** The models a nightly dream can run on: Claude Code's aliases, or `agent`, the agent's own. */
export const DREAM_MODELS = ['sonnet', 'haiku', 'agent'] as const

/** Model ids earlier releases offered; a saved one keeps running and stays a valid choice. */
export const PINNED_DREAM_MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5'] as const
export type DreamModel = (typeof DREAM_MODELS)[number] | (typeof PINNED_DREAM_MODELS)[number]

const wallTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 01:00')

/** Nightly Dreaming: off until the user turns it on, in a window in a named zone, under caps. */
export interface DreamSettings {
  enabled: boolean
  /** Local wall times; an end at or before the start ends on the next day. */
  window_start: string
  window_end: string
  /** The IANA zone the window is in, saved explicitly; null until the user first saves one. */
  zone: string | null
  model: DreamModel
  dream_budget_usd: number
  night_budget_usd: number
  /** How many dreams may run at once, 1 to 3. */
  at_once: number
  /** Whether each dream ends with a tidy of its agent's workspace that Seti applies on its own. */
  cleanups: boolean
}

export const DREAM_SETTINGS_DEFAULTS: DreamSettings = {
  enabled: false,
  window_start: '01:00',
  window_end: '05:00',
  zone: null,
  model: 'sonnet',
  dream_budget_usd: 1,
  night_budget_usd: 5,
  at_once: 1,
  cleanups: false,
}

export const dreamSettingsInput = z
  .strictObject({
    enabled: z.boolean().optional(),
    window_start: wallTime.optional(),
    window_end: wallTime.optional(),
    zone: z.string().trim().min(1).max(64).optional(),
    model: z.enum([...DREAM_MODELS, ...PINNED_DREAM_MODELS]).optional(),
    dream_budget_usd: z.number().min(0.1).max(10).optional(),
    night_budget_usd: z.number().min(0.5).max(100).optional(),
    at_once: z.number().int().min(1).max(3).optional(),
    cleanups: z.boolean().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, 'Change at least one setting')
export type DreamSettingsInput = z.input<typeof dreamSettingsInput>

/** One agent's or one workspace's Dreaming switch. */
export const dreamToggle = z.strictObject({ on: z.boolean() })
export type DreamToggle = z.input<typeof dreamToggle>

/** A night of Dreaming: its window, its dreams, and the agents left out by reason. */
export interface DreamNight {
  night: string
  /** The zone and window it was planned in; null on a day only Dream now ran. */
  zone: string | null
  window_start: string | null
  window_end: string | null
  /** `open` in its window; `missed` if Seti was down for all of it; `manual` for Dream now only. */
  state: 'open' | 'ended' | 'missed' | 'manual'
  runs: DreamRun[]
  /** Agents left out when the night was planned, counted by reason. */
  skipped: Record<string, number>
  cost_usd: number
}

/** What a dream proposes for the trash from Seti's list; Seti checks it and decides. */
export const dreamProposalInput = z.strictObject({
  target: z.string().trim().min(1).max(1000).describe("The absolute path, exactly as Seti's list names it"),
  reason: line(200).describe('One line: why the agent no longer needs it'),
})
export type DreamProposalInput = z.infer<typeof dreamProposalInput>

/**
 * What a dream's workspace tidy touches: rebuildable folders and merged clones Seti removes
 * outright, and what the dream proposed, which Seti moves into the trash.
 */
export type DreamCleanupKind = 'rebuildable' | 'clone' | 'trash'

/** `pending` while the dream runs; then removed outright, moved into the trash, or refused. */
export type DreamCleanupState = 'pending' | 'removed' | 'trashed' | 'refused'

/** One thing a dream's workspace tidy removed, moved into the trash or refused, with why. */
export interface DreamCleanup {
  id: number
  run_id: number
  task_id: string
  kind: DreamCleanupKind
  target: string
  reason: string
  bytes: number
  state: DreamCleanupState
  /** Why Seti refused it; null otherwise. */
  detail: string | null
  created_at: string
  decided_at: string | null
}

/** Something a dream's tidy moved aside, kept until `purge_after` or sooner on a tight disk. */
export interface TrashItem {
  id: number
  task_id: string
  proposal_id: number
  original_path: string
  bytes: number
  created_at: string
  purge_after: string
  restored_at: string | null
}

/** What Dream now started: one dream of each agent that may dream, one after another. */
export interface DreamNowResult {
  /** The agents queued, in the order they dream. */
  queued: number
  /** Agents left out, counted by reason. */
  skipped: Record<string, number>
}

/** A configuration change Seti applied for a dream, which Undo restores exactly. */
export interface DreamTidy {
  id: number
  run_id: number
  task_id: string
  kind: 'unsubscribe'
  /** What it changed, as the user knows it: the channel's name. */
  label: string
  reason: string
  state: 'applied' | 'undone'
  applied_at: string
  undone_at: string | null
}
