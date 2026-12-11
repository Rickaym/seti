import type { Pins } from './layout-pins.js'

/** Tests that run classic because Calm lacks what they check or gets it wrong, with the gap. */
export const CALM_GAPS: Pins = {
  'wordmark.spec.ts': {
    'hovering the logo spells out SETI over the band without moving it, and leaving folds it back':
      'Calm sky bar has a plain Seti label: no SETI wordmark that spells out its phrase on hover',
    'keyboard focus spells out SETI and Escape folds it back':
      'Calm sky bar has a plain Seti label: no SETI wordmark that spells out its phrase on focus',
    'the spelled-out phrase keeps the logo ink, with no accent colour or glow':
      'Calm sky bar has no SETI wordmark, so the spelled-out phrase and its ink do not exist',
    'with reduced motion the phrase still shows on hover':
      'Calm sky bar has no SETI wordmark, so the reduced-motion phrase on hover does not exist',
  },
}
