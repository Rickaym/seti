import type { AgentColor, WireRow } from '@seti/shared'

/**
 * The start page's own states as a first message turns it into the agent's chat: idle with the
 * greeting, sending while Seti plans the agent, then created once it has its id and name.
 */
export type Launch =
  | { phase: 'idle' }
  | { phase: 'sending'; text: string }
  | { phase: 'created'; text: string; taskId: string; title: string; color: AgentColor | null }

export type LaunchEvent =
  | { type: 'send'; text: string }
  | { type: 'created'; taskId: string; title: string; color: AgentColor | null }
  | { type: 'failed' }
  /** The user went back to a fresh start page before the agent's view took over. */
  | { type: 'reset' }

export const IDLE: Launch = { phase: 'idle' }

/** The next state; an event out of turn, such as a second send, changes nothing. */
export function launchStep(state: Launch, event: LaunchEvent): Launch {
  switch (event.type) {
    case 'reset':
      return IDLE
    case 'send':
      return state.phase === 'idle' ? { phase: 'sending', text: event.text } : state
    case 'created':
      return state.phase === 'sending'
        ? { phase: 'created', text: state.text, taskId: event.taskId, title: event.title, color: event.color }
        : state
    case 'failed':
      return state.phase === 'sending' ? IDLE : state
  }
}

/** The page reads as the chat from the moment the message is sent. */
export const launched = (state: Launch): state is Exclude<Launch, { phase: 'idle' }> => state.phase !== 'idle'

/** How long the start page waits for the agent's first messages before it hands over regardless. */
export const PAINT_WAIT_MS = 4000

/** Hands over once the agent's messages are loaded and its name written, or after the wait. */
export const handOverDue = (painted: boolean, settled: boolean, waitedMs: number) =>
  settled && (painted || waitedMs >= PAINT_WAIT_MS)

/** While Seti plans the agent; once it exists, while its session starts. */
export const PLANNING = 'Setting up the agent: picking context and tools...'
export const STARTING = 'Starting its session: workspace and sandbox...'

/**
 * A new agent's first turn is starting: it runs and holds nothing yet but the user's messages,
 * `unsent` of which have no row yet.
 */
export const firstTurnStarting = (running: boolean, rows: readonly Pick<WireRow, 'kind'>[], unsent: number) =>
  running && rows.length + unsent > 0 && rows.every((row) => row.kind === 'prompt')
