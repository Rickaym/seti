import { idsIn, type MessagingAdapter, type RequestPlain } from '@seti/shared'
import { now } from '../db.js'
import { plainMcp } from '../policy/plain-mcp.js'
import { clientTarget, plainSlackClient, slackClientSummary, slackClientTool } from '../policy/plain-slack-client.js'
import { plainSlack, slackDisplay, slackTool } from '../policy/plain-slack.js'
import { misfitPlain } from '../policy/slack-client-misfit.js'
import { NAME_STALE_MS, slackSendSummary } from '../slack/destination.js'
import { slackClientNamesIn, slackClientSendFields, slackNamesIn, slackSendFields } from '../slack/fields.js'
import { withReplying } from '../slack/replying.js'
import { slackClientSentIn, slackSentIn } from '../slack/sent.js'
import { uploadName } from '../slack/uploads.js'
import { slackNames } from '../store/slack-names.js'
import { SLACK_CLIENT_PROFILE, SLACK_PROFILE } from './profiles.js'

/** When Seti last saw a name, if that is long enough ago that it may have changed; else null. */
async function staleSince(id: string | null): Promise<string | null> {
  const seen = id === null ? undefined : await slackNames.seen(id)
  const old = seen !== undefined && Date.parse(now()) - Date.parse(seen.learned_at) > NAME_STALE_MS
  return old ? seen.learned_at.slice(0, 10) : null
}

/** A Slack call in plain words, with the names Seti learned from Slack for its ids. */
async function slackWords(taskId: string, tool: string, input: Record<string, unknown>): Promise<RequestPlain | null> {
  if (slackTool(tool) === undefined) {
    return plainMcp(tool, input)
  }
  const target = typeof input.channel_id === 'string' && input.channel_id.trim() !== '' ? input.channel_id : null
  const look = {
    names: await slackNames.of(slackNamesIn(input)),
    staleSince: await staleSince(target),
    fileName: (fileId: string) => uploadName(taskId, fileId),
  }
  return withReplying(plainSlack(tool, input, look), taskId, { channel: target, thread: input.thread_ts })
}

/**
 * A call of the user's own Slack server in plain words, a destination given by name resolved
 * against the names Seti holds: one id, or none when it knows none or several. A call with an
 * argument the tool does not define gets the generic form led by a caution that names it.
 */
async function slackClientWords(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
): Promise<RequestPlain | null> {
  const misfit = misfitPlain(tool, input)
  if (misfit !== null) {
    return misfit
  }
  const target = clientTarget(input)
  const named = target === null || 'id' in target ? [] : await slackNames.named(target.name, target.kind)
  const resolved = named.length === 1 ? (named[0] ?? null) : null
  const id = target !== null && 'id' in target ? target.id : resolved
  const text = typeof input.text === 'string' ? input.text : ''
  const names = await slackNames.of([...(id === null ? [] : [id]), ...idsIn(text)])
  const plain = plainSlackClient(tool, input, { names, resolved, staleSince: await staleSince(id) })
  return withReplying(plain, taskId, { channel: id, thread: input.thread_ts })
}

/** Slack's own server behind the messaging seam: channels and people by the names Seti learned. */
export const SLACK_ADAPTER: MessagingAdapter = {
  ...SLACK_PROFILE,
  sendFields: slackSendFields,
  namesIn: slackNamesIn,
  display: slackDisplay,
  words: async ({ taskId, tool, input }) => slackWords(taskId, tool, input),
  sentIn: slackSentIn,
  summary: slackSendSummary,
}

/** A Slack server the user marked as theirs: a destination by id or as written, names as learned. */
export const SLACK_CLIENT_ADAPTER: MessagingAdapter = {
  ...SLACK_CLIENT_PROFILE,
  sendFields: slackClientSendFields,
  namesIn: slackClientNamesIn,
  display: slackDisplay,
  words: async ({ taskId, tool, input }) =>
    slackClientTool(tool) === undefined
      ? plainMcp(tool, input)
      : ((await slackClientWords(taskId, tool, input)) ?? plainMcp(tool, input)),
  sentIn: slackClientSentIn,
  summary: async (tool, input) => Promise.resolve(slackClientSummary(tool, input)),
}
