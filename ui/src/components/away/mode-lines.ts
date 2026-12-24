import type { AwayMode } from '@seti/shared'

/** What each mode does while you are away, in one sentence, shown where it is picked. */
export const AWAY_MODE_LINES: Record<AwayMode, string> = {
  hold: 'Seti allows nothing while you are away.',
  flow: 'Allows every request once while you are away, except lasting access changes. Deny rules still apply.',
}
