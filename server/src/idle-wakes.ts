import { closingQuestion, eventsOf, payloadEvents, turnBlocksOf, type RuntimeEvent } from '@seti/shared'
import { looksOnly } from './looks-only.js'
import { idleWakes } from './store/idle-wakes.js'

/** The agent hears of a streak at this many idle wakes, then at each `growth` times as many. */
export const IDLE_WAKES = { first: 6, growth: 4 } as const

/** A turn with more rows than this did something, whatever they hold. */
const TURN_ROWS = 60
/** More text than this is a report, not word that nothing needs doing. */
const NOTHING_CHARS = 500

/** Whether a turn needed nothing: it ended well, only looked, and neither reported nor asked. */
function neededNothing(events: readonly RuntimeEvent[]): boolean {
  const ends = eventsOf(events, 'turn.ended')
  if (ends.length === 0 || ends.some((end) => end.status !== 'ok')) {
    return false
  }
  if (!eventsOf(events, 'tool.started').every(({ call }) => looksOnly(call))) {
    return false
  }
  const blocks = turnBlocksOf(events)
  const written = blocks.reduce((sum, block) => sum + (block.text?.length ?? 0), 0)
  return written <= NOTHING_CHARS && !closingQuestion(blocks).asks
}

/** The idle channel wakes in a row the agent's last turn ends, read from that turn alone. */
async function streakSoFar(taskId: string): Promise<number> {
  const last = await idleWakes.lastPrompt(taskId)
  if (last === undefined || last.streak === null) {
    return 0
  }
  const rows = await idleWakes.turnRows(taskId, last.id, TURN_ROWS + 1)
  const events = rows.flatMap((row) => payloadEvents(row.payload, row.runtime))
  return rows.length <= TURN_ROWS && neededNothing(events) ? last.streak : 0
}

function noteDue(streak: number): boolean {
  let step: number = IDLE_WAKES.first
  while (step < streak) {
    step *= IDLE_WAKES.growth
  }
  return step === streak
}

const note = (streak: number) =>
  `Your last ${String(streak)} turns that channel events started needed nothing, and each cost a full turn. ` +
  'Unless the user needs this pace, make the channel wake you less: a longer interval, a script that returns ' +
  'nothing while there is nothing to do, fewer event kinds, or a poller, which wakes you only on a change. ' +
  'Keep every check the user relies on. If you cannot change the channel, suggest it to the user once.'

export interface Wake {
  /** The streak this wake makes if its turn needs nothing either, for its prompt row. */
  streak: number
  note: string | null
}

/**
 * Counts a wake the agent gets a turn of its own for. Only wakes with channel events add to the
 * streak and carry the note, since those have a pace to change; others leave the streak as it is.
 */
export async function countWake(taskId: string, channelEvents: number): Promise<Wake> {
  const before = await streakSoFar(taskId)
  return channelEvents === 0
    ? { streak: before, note: null }
    : { streak: before + 1, note: noteDue(before) ? note(before) : null }
}
