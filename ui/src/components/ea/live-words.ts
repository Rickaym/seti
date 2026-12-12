import type { CallState } from './call-state'
import { barStatus } from './call-status'

/** Who said the latest line of a live call. */
export const SPEAKER = { user: 'You', bot: 'EA' } as const

/** Words that change with every breath of a call, so a screen reader hears Listening instead. */
const PASSING: ReadonlySet<string> = new Set(['Hearing you', 'EA speaking'])

/** What a screen reader hears when the live EA changes state: once per change, politely. */
export function spokenState(call: CallState, live: boolean): string {
  if (!live) {
    return ''
  }
  if (call.phase === 'idle' || call.phase === 'error') {
    return 'EA waits for a click to listen'
  }
  const word = barStatus(call)
  return `EA ${PASSING.has(word) ? 'Listening' : word}`
}
