import { slackPlace, type MessagingCall, type PlainReplying, type RequestPlain } from '@seti/shared'
import { replyingOf } from '../policy/plain-replying.js'
import { TS, SLACK_ID } from '../policy/plain-slack.js'
import { threadAnswered } from '../sources/lookup.js'
import { slackTime } from '../sources/refs.js'
import { slackNames } from '../store/slack-names.js'

const HIDDEN = 'Hidden characters removed here'

/** A thread's `ts` as a time people read: its minute in UTC. */
const tsTime = (ts: string) => `${slackTime(ts).slice(0, 16).replace('T', ' ')} UTC`

type Caller = Pick<MessagingCall, 'taskId' | 'tool' | 'identify'>

/**
 * Whether a read's server may say what a send answers: the server the send goes to, or one Seti
 * knows as Slack by its host or the user's mark, never by a name or a tool's name alone.
 */
const trustedFor =
  ({ tool, identify }: Caller) =>
  async (readServer: string) => {
    if (readServer === (tool.split('__')[1] ?? '')) {
      return true
    }
    const service = identify === undefined ? null : await identify(readServer)
    return service === 'slack' || service === 'slack-client'
  }

/** Where a call goes: its channel and thread when both are Slack ids, else null. */
const threadOf = (channel: string | null, thread: unknown) =>
  channel !== null && SLACK_ID.test(channel) && typeof thread === 'string' && TS.test(thread)
    ? { channel, ts: thread }
    : null

/**
 * The thread a Slack reply answers, as the agent's own earlier read through a trusted server
 * showed it, with the place's name Seti learned; null when the call names no thread or the agent
 * read none of it.
 */
async function slackReplying(
  caller: Caller,
  place: { channel: string; ts: string },
): Promise<{ replying: PlainReplying; hid: boolean } | null> {
  const answered = await threadAnswered(caller.taskId, place, trustedFor(caller))
  if (answered === null) {
    return null
  }
  const where = slackPlace(place.channel, await slackNames.of([place.channel]))
  const { kind, from, fromHint, lines } = answered
  const at = answered.at ?? (kind === 'start' ? tsTime(place.ts) : null)
  return replyingOf({ kind, where, from, fromHint, at, text: lines.join('\n') }, where)
}

/** The note with the hidden-characters fact once, as the send's own facts would state it. */
function withHidden(plain: RequestPlain): RequestPlain {
  const note = plain.note ?? ''
  const noted = note.includes(HIDDEN) ? note : [note, HIDDEN].filter((one) => one !== '').join('. ')
  return { ...plain, note: noted, warn: true, quick: false }
}

/** The words with what the reply answers beside them, when Seti knows it. */
export async function withReplying(
  plain: RequestPlain | null,
  caller: Caller,
  { channel, thread }: { channel: string | null; thread: unknown },
): Promise<RequestPlain | null> {
  const place = threadOf(channel, thread)
  if (plain === null || place === null) {
    return plain
  }
  const shown = await slackReplying(caller, place).catch(() => null)
  if (shown === null) {
    return plain
  }
  const replied = { ...plain, replying: shown.replying }
  return shown.hid ? withHidden(replied) : replied
}
