import { callActive, latestLine, type CallState } from '@/components/ea/call-state'
import { barStatus, CALL_SHORTCUT, idleLook, statusOf, type Light } from '@/components/ea/call-status'
import { SPEAKER } from '@/components/ea/live-words'
import type { SetupNeed } from '@/components/ea/useEaHealth'

/** Live keeps the card surface; quiet is the muted rest; fault is a real failure, in red. */
export type ChipTone = 'live' | 'quiet' | 'fault'

/** What the EA's chip shows in one state: its light, the word after EA, and the line under it. */
export interface ChipLook {
  tone: ChipTone
  light: Light
  word: string
  line: string
  /** The line is a caption: the latest words of the call. */
  caption: boolean
  /** The open button's accessible name, which says the state, such as "EA, listening". */
  name: string
  /** An off state's way out, said in the tooltip and to screen readers instead of a line. */
  fix: string | null
}

const lower = (word: string) => word.charAt(0).toLowerCase() + word.slice(1)

const named = (word: string) => `EA, ${lower(word)}`

function liveLook(call: CallState): ChipLook {
  const { light, label } = statusOf(call)
  const said = latestLine(call.captions)
  return {
    tone: 'live',
    light,
    word: barStatus(call),
    line: said === null ? `Hang up with ${CALL_SHORTCUT.label}` : `${SPEAKER[said.kind]}: ${said.text}`,
    caption: said !== null,
    name: named(label === 'EA speaking' ? 'Speaking' : label),
    fix: null,
  }
}

const quiet = (word: string, line: string): ChipLook => ({
  tone: 'quiet',
  light: 'off',
  word,
  line,
  caption: false,
  name: named(word),
  fix: null,
})

const off = (word: string, fix: string): ChipLook => ({ ...quiet(word, ''), fix })

/**
 * The chip's look: a call's state while one runs, then a wait for a click, else the rest, where
 * setup is an off state and only a failed call the user started is a fault.
 */
export function chipLook(call: CallState, need: SetupNeed | null, waiting: boolean): ChipLook {
  if (callActive(call.phase)) {
    return liveLook(call)
  }
  if (waiting) {
    return { ...quiet('Waiting', 'Click to let the EA listen'), tone: 'live', name: 'EA, waiting for a click' }
  }
  if (need !== null) {
    return need.kind === 'down'
      ? off('Not running', 'Set it up in Settings, EA')
      : off('Not set up', 'Add its keys in Settings, EA')
  }
  if (idleLook(call.phase, false, call.failure?.auto === true) === 'failed') {
    return { ...quiet('Call failed', call.error ?? 'The last call failed'), tone: 'fault', light: 'bad' }
  }
  return quiet('Ready', '')
}
