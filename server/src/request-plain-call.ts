import { idsIn, type RequestPlain } from '@seti/shared'
import { now } from './db.js'
import { plainSlack, slackTool } from './policy/plain-slack.js'
import { plainWhatsapp } from './policy/plain-whatsapp.js'
import { NAME_STALE_MS } from './slack/destination.js'
import { uploadName } from './slack/uploads.js'
import { slackNames } from './store/slack-names.js'

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** A Slack call in plain words, with the names Seti learned from Slack for its ids. */
async function slackWords(taskId: string, tool: string, input: Record<string, unknown>): Promise<RequestPlain | null> {
  const target = textOf(input.channel_id)
  const body = `${textOf(input.message)}\n${textOf(input.initial_comment)}`
  const names = await slackNames.of([...(target === '' ? [] : [target]), ...idsIn(body)])
  const seen = target === '' ? undefined : await slackNames.seen(target)
  const old = seen !== undefined && Date.parse(now()) - Date.parse(seen.learned_at) > NAME_STALE_MS
  const look = {
    names,
    staleSince: old ? seen.learned_at.slice(0, 10) : null,
    fileName: (fileId: string) => uploadName(taskId, fileId),
  }
  return plainSlack(tool, input, look)
}

/**
 * An MCP call in plain words where Seti knows the tool: a Slack or WhatsApp send, upload or read.
 * Null for any other call, or one Seti cannot account for in full, which shows as written.
 */
export async function plainCall(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
): Promise<RequestPlain | null> {
  try {
    return slackTool(tool) === undefined ? plainWhatsapp(tool, input) : await slackWords(taskId, tool, input)
  } catch (e) {
    process.stderr.write(`permissions: no plain words for ${tool}: ${e instanceof Error ? e.name : 'error'}\n`)
    return null
  }
}
