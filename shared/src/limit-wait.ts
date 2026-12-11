import { z } from 'zod'
import { orDefault } from './lenient.js'

/** A plan window that resets at a known time, or a short burst limit that clears in minutes. */
export const LIMIT_KINDS = ['plan', 'burst'] as const
export type LimitKind = (typeof LIMIT_KINDS)[number]

/**
 * Why an agent rests until a usage limit lets it go on, and when Seti continues it by itself. A
 * plan limit with a known reset has `resets_at`; without one Seti backs off and tries again.
 */
export interface LimitWait {
  kind: LimitKind
  /** When the window that stopped the turn resets; null when the runtime did not say. */
  resets_at: string | null
  /** When Seti continues the agent, paced after the reset; it may start a little later. */
  continues_at: string
  /** The provider's message about the limit, on one line. */
  reason: string
  /** Automatic continues since the user last acted, which end in a stopped turn past the cap. */
  continues: number
}

export const limitWaitSchema = z.object({
  kind: z.enum(LIMIT_KINDS),
  resets_at: z.string().nullable(),
  continues_at: z.string(),
  reason: z.string(),
  continues: z.number().int().nonnegative(),
})

/** A task response's limit wait, null when it carries none or one this client cannot read. */
export const limitWaitField = orDefault<LimitWait | null>('limit_wait', limitWaitSchema.nullable(), null)

/** The state's name wherever it reads in words. */
export const LIMIT_WAIT_LABEL = 'Waiting for limit'

/**
 * The reason line of a waiting agent: when it continues, in the reader's clock, or that it
 * continues once the limit allows when the runtime gave no reset time.
 */
export function limitWaitLine(wait: Pick<LimitWait, 'resets_at' | 'continues_at'>, clock: (at: Date) => string) {
  return wait.resets_at === null
    ? `${LIMIT_WAIT_LABEL}, continues when the limit allows`
    : `${LIMIT_WAIT_LABEL}, continues at ${clock(new Date(wait.continues_at))}`
}
