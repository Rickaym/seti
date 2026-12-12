import { z } from 'zod'

/** What a forgotten PR waits on: nobody, an answer to a review or comment, or a failing check. */
export const QUIET_PR_CAUSES = ['quiet', 'review', 'checks'] as const
export type QuietPrCause = (typeof QUIET_PR_CAUSES)[number]

const DAY_MS = 86_400_000

/** An open PR with nothing on it and no turn of its agent for this long is forgotten. */
export const QUIET_PR_MS = 3 * DAY_MS
/** A review, comment or failing check nobody answered is forgotten sooner. */
export const UNANSWERED_PR_MS = DAY_MS
/** How long Dismiss hides an agent's forgotten PR. */
export const QUIET_PR_DISMISS_MS = 7 * DAY_MS

/** A resting agent's open PR that nothing has happened on for a while. */
export interface QuietPr {
  url: string
  /** When the PR or its agent last did anything. */
  since: string
  cause: QuietPrCause
}

export const quietPrSchema = z.object({
  url: z.string(),
  since: z.string(),
  cause: z.enum(QUIET_PR_CAUSES),
})

/** The standard message that asks an agent to pick its forgotten PR up again. */
export function pickUpPrompt(quiet: Pick<QuietPr, 'url' | 'cause'>): string {
  const ask: Record<QuietPrCause, string> = {
    quiet: 'check where it stands and take it forward, or tell me what it waits on',
    review: 'answer the open review comments',
    checks: 'look at the failing checks and fix them',
  }
  return `Your pull request ${quiet.url} has gone quiet. Please ${ask[quiet.cause]}.`
}
