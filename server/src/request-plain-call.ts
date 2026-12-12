import { idsIn, SHARED_TOOL_SERVER, type RequestPlain } from '@seti/shared'
import { now } from './db.js'
import { seenMessage } from './gmail/reads.js'
import { messagingService, type MessagingService } from './mcp-identity.js'
import { adapterCallKind, messagingAdapter } from './messaging/registry.js'
import { plainGmail } from './policy/plain-gmail-manage.js'
import { plainMcp } from './policy/plain-mcp.js'
import { plainUnknown } from './policy/plain-read-send.js'
import { clientTarget, plainSlackClient, slackClientTool } from './policy/plain-slack-client.js'
import { plainSlack, slackTool } from './policy/plain-slack.js'
import type { ToolDeclaration } from './policy/send-reading.js'
import { misfitPlain } from './policy/slack-client-misfit.js'
import { NAME_STALE_MS } from './slack/destination.js'
import { uploadName } from './slack/uploads.js'
import { slackNames } from './store/slack-names.js'
import { declarationOf } from './tool-declarations.js'

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** When Seti last saw a name, if that is long enough ago that it may have changed; else null. */
async function staleSince(id: string | null): Promise<string | null> {
  const seen = id === null ? undefined : await slackNames.seen(id)
  const old = seen !== undefined && Date.parse(now()) - Date.parse(seen.learned_at) > NAME_STALE_MS
  return old ? seen.learned_at.slice(0, 10) : null
}

/** A Slack call in plain words, with the names Seti learned from Slack for its ids. */
async function slackWords(taskId: string, tool: string, input: Record<string, unknown>): Promise<RequestPlain | null> {
  const target = textOf(input.channel_id)
  const body = `${textOf(input.message)}\n${textOf(input.initial_comment)}`
  const names = await slackNames.of([...(target === '' ? [] : [target]), ...idsIn(body)])
  const look = {
    names,
    staleSince: await staleSince(target === '' ? null : target),
    fileName: (fileId: string) => uploadName(taskId, fileId),
  }
  return plainSlack(tool, input, look)
}

/**
 * A call of the user's own Slack server in plain words, a destination given by name resolved
 * against the names Seti holds: one id, or none when it knows none or several. A call with an
 * argument the tool does not define gets the generic form led by a caution that names it.
 */
async function slackClientWords(tool: string, input: Record<string, unknown>): Promise<RequestPlain | null> {
  const misfit = misfitPlain(tool, input)
  if (misfit !== null) {
    return misfit
  }
  const target = clientTarget(input)
  const named = target === null || 'id' in target ? [] : await slackNames.named(target.name, target.kind)
  const resolved = named.length === 1 ? (named[0] ?? null) : null
  const id = target !== null && 'id' in target ? target.id : resolved
  const names = await slackNames.of([...(id === null ? [] : [id]), ...idsIn(textOf(input.text))])
  return plainSlackClient(tool, input, { names, resolved, staleSince: await staleSince(id) })
}

/** Seti's own servers, whose tools Seti words itself and never reads as another server's send. */
const OWN_SERVERS = new Set(['seti', SHARED_TOOL_SERVER])

/** How Seti tells what a server is and what a tool declares; tests pass their own. */
interface Known {
  identify?: (server: string) => Promise<MessagingService | null>
  declare?: (tool: string) => ToolDeclaration
}

/** A call of a recognised service from its entries; undefined when no entry knows the tool. */
async function serviceWords(
  taskId: string,
  service: MessagingService,
  tool: string,
  input: Record<string, unknown>,
): Promise<RequestPlain | null | undefined> {
  const adapter = messagingAdapter(service)
  if (adapter !== null) {
    return adapterCallKind(adapter, tool) === null ? undefined : adapter.words({ taskId, tool, input })
  }
  if (service === 'slack' && slackTool(tool) !== undefined) {
    return slackWords(taskId, tool, input)
  }
  if (service === 'slack-client' && slackClientTool(tool) !== undefined) {
    return (await slackClientWords(tool, input)) ?? plainMcp(tool, input)
  }
  if (service === 'gmail') {
    const look = { message: (id: string) => seenMessage(taskId, id) }
    return plainGmail(tool, input, look) ?? plainMcp(tool, input)
  }
  return undefined
}

/**
 * An MCP call in plain words: a call of a tool a messaging adapter's patterns name, such as a
 * WhatsApp send or read, in its words; a Slack send, upload or read from its entries with
 * the names Seti learned, when Seti knows the server as that service by where it connects (null,
 * so it shows as written, when an entry cannot account for it); a send or reaction of a Slack
 * server the user marked as theirs, or a Gmail call, from its table, or in the generic form when
 * an argument is one the table lacks, led by a caution when the Slack tool does not define it;
 * a call of a server Seti does not recognise read as a message where it can be; any other call,
 * a look-alike server's included, in the tidy generic form, marked unrecognised when Seti does
 * not know its server as a messaging service.
 */
export async function plainCall(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
  { identify = messagingService, declare = declarationOf }: Known = {},
): Promise<RequestPlain | null> {
  try {
    const [prefix, server = ''] = tool.split('__')
    const service = prefix === 'mcp' ? await identify(server) : null
    const known = service === null ? undefined : await serviceWords(taskId, service, tool, input)
    if (known !== undefined) {
      return known
    }
    if (service !== null) {
      return plainMcp(tool, input)
    }
    if (prefix === 'mcp' && !OWN_SERVERS.has(server)) {
      return plainUnknown(tool, input, declare(tool))
    }
    const generic = plainMcp(tool, input)
    return generic === null ? null : { ...generic, unrecognised: true }
  } catch (e) {
    process.stderr.write(`permissions: no plain words for ${tool}: ${e instanceof Error ? e.name : 'error'}\n`)
    return null
  }
}
