import { oneLine, type PlainReplying, type RequestPlain } from '@seti/shared'

/**
 * What a request card shows above the block that says what a reply answers: an email's subject
 * line (null where the card shows none), or the headline that names a Slack thread's place.
 */
export type ReplyCard = { subject: string | null } | { headline: string }

/** The "Re:", "Fwd:" and "Fw:" marks a subject may start with, any number of them. */
const MARKS = /^(?:(?:re|fwd?)\s*:\s*)+/i

/** A subject as people compare two: no reply or forward marks, spacing or case. */
const bare = (subject: string) => oneLine(oneLine(subject).replace(MARKS, '')).toLowerCase()

/**
 * Whether the card already says where the reply goes: the same subject once its marks are
 * ignored, or a headline that names the place.
 */
export function placeRepeats(replying: Pick<PlainReplying, 'where'>, card: ReplyCard): boolean {
  if ('subject' in card) {
    return card.subject !== null && bare(card.subject) === bare(replying.where)
  }
  const line = ` ${card.headline} `
  return line.includes(` ${replying.where} `) || line.includes(` ${replying.where},`)
}

/** The card's headline: the first action's line, which names a Slack thread's place. */
export const headlineOf = (plain: RequestPlain | null | undefined): string => plain?.actions[0]?.text ?? ''
