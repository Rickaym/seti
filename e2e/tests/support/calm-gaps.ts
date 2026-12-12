import type { Pins } from './layout-pins.js'

/** Tests that run classic because Calm lacks what they check or gets it wrong, with the gap. */
export const CALM_GAPS: Pins = {
  'claude-logins.spec.ts': {
    'saves two logins, switches from the status bar and Ctrl+K, and restarts an agent on its next turn':
      'the Claude account row in the Calm Status list opens no login menu; its folded twin shares the menu state',
  },
}
