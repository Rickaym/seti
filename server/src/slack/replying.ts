import { slackPlace, type PlainReplying, type RequestPlain } from '@seti/shared'
import { replyingOf } from '../policy/plain-replying.js'
import { TS, SLACK_ID } from '../policy/plain-slack.js'
import { threadParent } from '../sources/lookup.js'
import { slackTime } from '../sources/refs.js'
import { slackNames } from '../store/slack-names.js'

/** A thread's `ts` as a time people read: its minute in UTC. */
const tsTime = (ts: string) => `${slackTime(ts).slice(0, 16).replace('T', ' ')} UTC`

/**
 * The thread a Slack reply answers, as the agent's own earlier read of it showed its first
 * message, with the place's name Seti learned; null when the call names no thread or the agent
 * read none of it.
 */
async function slackReplying(taskId: string, channel: string | null, thread: unknown): Promise<PlainReplying | null> {
  if (channel === null || !SLACK_ID.test(channel) || typeof thread !== 'string' || !TS.test(thread)) {
    return null
  }
  const parent = await threadParent(taskId, channel, thread)
  if (parent === null) {
    return null
  }
  const where = slackPlace(channel, await slackNames.of([channel]))
  const seen = { where, from: parent.from, at: parent.at ?? tsTime(thread), text: parent.lines.join('\n') }
  return replyingOf(seen, where)
}

/** The words with what the reply answers beside them, when Seti knows it. */
export async function withReplying(
  plain: RequestPlain | null,
  taskId: string,
  { channel, thread }: { channel: string | null; thread: unknown },
): Promise<RequestPlain | null> {
  if (plain === null) {
    return null
  }
  const replying = await slackReplying(taskId, channel, thread).catch(() => null)
  return replying === null ? plain : { ...plain, replying }
}
