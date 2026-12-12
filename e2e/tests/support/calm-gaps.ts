import type { Pins } from './layout-pins.js'

/** Tests that run classic because Calm lacks what they check or gets it wrong, with the gap. */
export const CALM_GAPS: Pins = {
  'claude-logins.spec.ts': {
    'saves two logins, switches from the status bar and Ctrl+K, and restarts an agent on its next turn':
      'the Claude account row in the Calm Status list opens no login menu; its folded twin shares the menu state',
  },
  'grid-list.spec.ts': {
    'the List toggle hides the agents list beside the grid and brings it back':
      "the grid's List toggle does nothing while the Calm sidebar is open, since the list is the sidebar",
  },
}
