import type { TaskDisplayStatus } from '@seti/shared'
import { useAutoJoinStatus, useEaCall } from './call-context'
import { callActive, type CallState } from './call-state'
import { barStatus, idleLook } from './call-status'
import { setupNeed, useEaHealth } from './useEaHealth'
import { useEaUnread } from './useEaInbox'

/** What the EA's row says about it: a shape, a word or count, and the detail for its tooltip. */
export interface EaNavState {
  glyph: TaskDisplayStatus | null
  word: string | null
  detail: string
  live: boolean
  /** A call can start from the row: the EA is set up and no call runs. */
  callable: boolean
}

const QUIET = { live: false, callable: false } as const

function inboxWords(unread: number, waiting: number): string | null {
  const parts = [
    unread > 0 ? `${String(unread)} new in the EA chat` : '',
    waiting > 0 ? `${String(waiting)} waiting for the EA` : '',
  ].filter((part) => part !== '')
  return parts.length === 0 ? null : parts.join(', ')
}

/** Between calls: setup or a failed call speak up, else the inbox count, else nothing. */
function idleState(call: CallState, needsSetup: boolean, unread: number, waiting: number): EaNavState {
  const look = idleLook(call.phase, needsSetup, call.failure?.auto === true)
  if (look === 'setup') {
    return { ...QUIET, glyph: 'interrupted', word: 'Setup', detail: 'The EA needs setup before it can take a call' }
  }
  if (look === 'failed') {
    return {
      glyph: 'error',
      word: 'Call failed',
      detail: call.error ?? 'The last EA call failed',
      ...QUIET,
      callable: true,
    }
  }
  const count = unread + waiting
  const detail = inboxWords(unread, waiting) ?? 'Open the EA'
  return { glyph: null, word: count > 0 ? String(count) : null, detail, live: false, callable: true }
}

/** The EA's state for its row in the sidebar, the rail and More. */
export function useEaNavState(): EaNavState {
  const call = useEaCall()
  const needsSetup = setupNeed(useEaHealth().state) !== null
  const gesture = useAutoJoinStatus() === 'needs-gesture' || call.audioBlocked
  const { data } = useEaUnread()
  if (callActive(call.phase)) {
    const word = barStatus(call)
    return { glyph: 'running', word, detail: `On a call: ${word}`, live: true, callable: false }
  }
  if (gesture) {
    return { ...QUIET, glyph: 'asking', word: 'Click to listen', detail: 'The EA waits for a click before it listens' }
  }
  return idleState(call, needsSetup, data?.unread ?? 0, data?.waiting ?? 0)
}

/** Whether the EA shows live: a call is on, starting, or waits for a click to listen. */
export function useEaLive(): boolean {
  const call = useEaCall()
  const joining = useAutoJoinStatus() === 'needs-gesture'
  return callActive(call.phase) || joining || call.audioBlocked
}
