import { z } from 'zod'

/** What agents read while the user is away, unless the user wrote their own words. */
export const DEFAULT_AWAY_MESSAGE =
  'The user is currently away. Proceed with caution if the work is reversible; otherwise shelve it and ask ' +
  'for approval again when the user returns.'

export const AWAY_MESSAGE_MAX = 500

/**
 * How Away answers held calls: Hold denies every one; Flow allows once the calls Seti can prove
 * are low-stakes and holds the rest as Hold does. Only the user picks Flow.
 */
export const AWAY_MODES = ['hold', 'flow'] as const
export type AwayMode = (typeof AWAY_MODES)[number]

/** How long Away may last before it turns itself off; null lasts until the user turns it off. */
export const AWAY_HOURS = [1, 2, 4, 8, 24] as const
export type AwayHours = (typeof AWAY_HOURS)[number]

/**
 * Turns Away on or off, with the hours it lasts when it turns on, sets the words agents read (an
 * empty text goes back to the default), or picks the mode. What is left out stays as it is.
 */
export const awayInput = z
  .object({
    on: z.boolean().optional(),
    hours: z
      .union(AWAY_HOURS.map((hours) => z.literal(hours)))
      .nullable()
      .optional(),
    message: z.string().trim().max(AWAY_MESSAGE_MAX).optional(),
    mode: z.enum(AWAY_MODES).optional(),
  })
  .refine(
    (input) => input.on !== undefined || input.message !== undefined || input.mode !== undefined,
    'Send on, message, mode or a mix',
  )
export type AwayInput = z.infer<typeof awayInput>

/**
 * What Away did with a request: denied a held call, answered a question for the user, shelved
 * what only the user grants until they are back, or allowed a low-stakes call once in Flow.
 */
export const AWAY_OUTCOMES = ['denied', 'answered', 'shelved', 'allowed'] as const
export type AwayOutcome = (typeof AWAY_OUTCOMES)[number]

/** One request Away answered or shelved. */
export interface AwayItem {
  outcome: AwayOutcome
  /** What the agent asked, in a few words. */
  what: string
  /** How many more times the agent asked the same while Away was on. */
  repeats: number
  at: string
}

/** One agent's requests while the user was away, for what it reads on return. */
export interface AwayAgent {
  task_id: string
  task_title: string
  denied: number
  answered: number
  shelved: number
  allowed: number
  items: AwayItem[]
}

export interface AwayState {
  on: boolean
  /** When Away turned on; null while it is off. */
  since: string | null
  /** When Away turns itself off; null while it is off or lasts until the user turns it off. */
  until: string | null
  /** The words agents read; the default when the user wrote none. */
  message: string
  mode: AwayMode
  /** How long the last Away was set to last, which a one-click start uses again; null until off. */
  hours: AwayHours | null
}

export const awayCount = (agent: Pick<AwayAgent, 'denied' | 'answered' | 'shelved' | 'allowed'>) =>
  agent.denied + agent.answered + agent.shelved + agent.allowed
