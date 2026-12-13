import { isMarkedService, SHARED_TOOL_SERVER, type RequestPlain } from '@seti/shared'
import { messagingService, serviceAdapter, type MessagingService } from './mcp-identity.js'
import { adapterCallKind } from './messaging/registry.js'
import { plainMcp } from './policy/plain-mcp.js'
import { plainUnknown } from './policy/plain-read-send.js'
import type { ToolDeclaration } from './policy/send-reading.js'
import { declarationOf } from './tool-declarations.js'

/** Seti's own servers, whose tools Seti words itself and never reads as another server's send. */
const OWN_SERVERS = new Set(['seti', SHARED_TOOL_SERVER])

/** How Seti tells what a server is and what a tool declares; tests pass their own. */
interface Known {
  identify?: (server: string) => Promise<MessagingService | null>
  declare?: (tool: string) => ToolDeclaration
}

/** A call in its service adapter's words; undefined when the adapter's patterns lack the tool. */
async function serviceWords(
  taskId: string,
  { server, service }: { server: string; service: MessagingService },
  tool: string,
  input: Record<string, unknown>,
): Promise<RequestPlain | null | undefined> {
  const adapter = await serviceAdapter(server, service)
  if (adapter === null || adapterCallKind(adapter, tool) === null) {
    return undefined
  }
  return adapter.words({ taskId, tool, input })
}

/**
 * An MCP call in plain words: a call of a tool a messaging adapter's patterns name, when Seti
 * knows the server as that service by what it is, in the adapter's words, such as a Slack,
 * WhatsApp or Gmail send with the names Seti learned (null, so it shows as written, when the
 * adapter cannot account for it); a call of a server Seti does not recognise read as a message
 * where it can be; any other call, a look-alike server's included, in the tidy generic form,
 * marked unrecognised when Seti does not know its server as a messaging service. A server the
 * user marked reads every tool through its adapter, a tool they left unsorted as a send.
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
    const known = service === null ? undefined : await serviceWords(taskId, { server, service }, tool, input)
    if (known !== undefined) {
      return known
    }
    if (service !== null && !isMarkedService(service)) {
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
