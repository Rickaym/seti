/**
 * Who started an agent's turn or took part in it: the user's own message or answer, the EA, an
 * agent, a mod, Seti itself (a resume after a restart), updates such as group chat, channel, PR
 * and CI messages, or background work reporting back, as a subagent or a command does.
 */
export const TURN_ORIGINS = ['user', 'ea', 'agent', 'mod', 'seti', 'updates', 'background'] as const
export type TurnOrigin = (typeof TURN_ORIGINS)[number]

/** Who a message is from when the EA writes it, as the agent reads it. */
export const EA_AUTHOR = 'the EA'
/** Who a message is from when Seti writes it, as after a restart. */
export const SETI_AUTHOR = 'Seti'

/** A prompt row as far as its origin goes: updates with no text, or who wrote it if not the user. */
interface PromptOrigin {
  auto?: boolean | undefined
  from?: string | undefined
}

/** Who a turn's prompt came from; any author other than the user's own hand is not the user's. */
export function promptOrigin({ auto, from }: PromptOrigin): TurnOrigin {
  if (auto === true) {
    return 'updates'
  }
  if (from === undefined) {
    return 'user'
  }
  if (from === EA_AUTHOR) {
    return 'ea'
  }
  if (from === SETI_AUTHOR) {
    return 'seti'
  }
  return from.startsWith('the ') && from.endsWith(' mod') ? 'mod' : 'agent'
}

/** The origin of one turn from its parts in order: the user's part wins, else the first part. */
export function chainOrigin(parts: readonly TurnOrigin[]): TurnOrigin {
  return parts.includes('user') ? 'user' : (parts[0] ?? 'background')
}

/**
 * Whether a turn that ended idle is announced as Finished: only one the user started or took
 * part in. An unknown origin, as on rows from before Seti recorded it, stays silent.
 */
export const announcesFinished = (origin: TurnOrigin | null): boolean => origin === 'user'
