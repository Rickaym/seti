import { idsIn, type RequestPlain } from '@seti/shared'
import { now } from './db.js'
import { seenMessage } from './gmail/reads.js'
import { messagingService, type MessagingService } from './mcp-identity.js'
import { plainGmail } from './policy/plain-gmail-manage.js'
import { plainMcp } from './policy/plain-mcp.js'
import { plainSlack, slackTool } from './policy/plain-slack.js'
import { plainWhatsapp, whatsappKnows } from './policy/plain-whatsapp.js'
import { NAME_STALE_MS } from './slack/destination.js'
import { uploadName } from './slack/uploads.js'
import { slackNames } from './store/slack-names.js'
import { whatsappLookup } from './whatsapp/lookup.js'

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
 * An MCP call in plain words: a Slack or WhatsApp send, upload or read from their entries with
 * the names Seti learned, when Seti knows the server as that service by where it connects (null,
 * so it shows as written, when an entry cannot account for it); a Gmail call from its table, or
 * in the generic form when an argument is one its schema lacks; any other call, a look-alike
 * server's included, in the tidy generic form.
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
    if (service === 'slack' && slackTool(tool) !== undefined) {
      return await slackWords(taskId, tool, input)
    }
    if (service === 'whatsapp' && whatsappKnows(tool)) {
      return plainWhatsapp(tool, input, await whatsappLookup(input))
    }
    if (service === 'gmail') {
      const look = { message: (id: string) => seenMessage(taskId, id) }
      return plainGmail(tool, input, look) ?? plainMcp(tool, input)
    }
    return plainMcp(tool, input)
  } catch (e) {
    process.stderr.write(`permissions: no plain words for ${tool}: ${e instanceof Error ? e.name : 'error'}\n`)
    return null
  }
}
