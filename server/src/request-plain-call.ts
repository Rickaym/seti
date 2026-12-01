import { idsIn, type RequestPlain } from '@seti/shared'
import { now } from './db.js'
import { messagingService, type MessagingService } from './mcp-identity.js'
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
 * An MCP call in plain words where Seti knows the tool and, by where it connects, the server: a
 * Slack or WhatsApp send, upload or read. Null for any other call, a look-alike server whose name
 * only resembles one, or a call Seti cannot account for in full, which shows as written.
 */
export async function plainCall(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
  identify: (server: string) => Promise<MessagingService | null> = messagingService,
): Promise<RequestPlain | null> {
  try {
    const [prefix, server = ''] = tool.split('__')
    const service = prefix === 'mcp' ? await identify(server) : null
    if (service === 'slack') {
      return slackTool(tool) === undefined ? null : await slackWords(taskId, tool, input)
    }
    return service === 'whatsapp' ? plainWhatsapp(tool, input) : null
  } catch (e) {
    process.stderr.write(`permissions: no plain words for ${tool}: ${e instanceof Error ? e.name : 'error'}\n`)
    return null
  }
}
