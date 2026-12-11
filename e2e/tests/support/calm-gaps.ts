import type { Pins } from './layout-pins.js'

/** Tests that run classic because Calm lacks what they check or gets it wrong, with the gap. */
export const CALM_GAPS: Pins = {
  'pad-tabs.phone.spec.ts': {
    'on a phone pads are tabs: add, type, switch, and a reload keeps both':
      'Calm phone pad tab is 32px tall, under the 44px touch target (New pad is fine)',
  },
  'pad-tabs.spec.ts': {
    'the tabs, New pad and the tab menu sit in the window header, one row high':
      'Calm pad window: the tab strip runs 2.5px below the 32px header row',
  },
}
