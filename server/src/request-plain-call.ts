import {
  addsHoldsOnly,
  SHARED_TOOL_SERVER,
  shadowNote,
  sortedOutsideSeti,
  type MessagingAdapter,
  type RequestPlain,
} from '@seti/shared'
import { shadowedFor } from './mcp-folder-servers.js'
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
  declare?: Declare
  /** Whether the agent's own folder sets up a server of this name, which runs in its place. */
  shadow?: (taskId: string, server: string) => Promise<boolean>
}

type Declare = (tool: string) => ToolDeclaration

/** A call in its service adapter's words; undefined when the adapter's patterns lack the tool. */
async function serviceWords(
  taskId: string,
  {
    server,
    service,
    declare,
    identify,
  }: { server: string; service: MessagingService } & Required<Omit<Known, 'shadow'>>,
  tool: string,
  input: Record<string, unknown>,
): Promise<RequestPlain | null | undefined> {
  const adapter = await serviceAdapter(server, service)
  if (adapter === null || adapterCallKind(adapter, tool) === null) {
    return undefined
  }
  const words = await adapter.words({ taskId, tool, input, identify })
  const sorted = sortedOutsideSeti(adapter) && words?.sends !== true
  return sorted ? (readAsSend(tool, input, declare(tool), adapter.sortedBy) ?? words) : words
}

const READ_AS_SEND = {
  user: 'You did not sort this as a send, but its call reads as a message, so it waits as one',
  mod: 'The mod did not sort this as a send, but its call reads as a message, so it waits as one',
} as const

/**
 * A call the user or a mod sorted as no send, as a send when Seti would read it as one on a
 * server it does not know, so a sorting never hides a send card; null otherwise.
 */
function readAsSend(
  tool: string,
  input: Record<string, unknown>,
  declaration: ToolDeclaration,
  by: MessagingAdapter['sortedBy'],
): RequestPlain | null {
  const unknown = plainUnknown(tool, input, declaration)
  const reading = by === 'mod' ? READ_AS_SEND.mod : READ_AS_SEND.user
  return unknown?.sends === true ? { ...unknown, quick: false, reading } : null
}

/**
 * The service a call's server is for this agent, and the one its own folder's server of that
 * name hides from it, if any.
 */
async function identityOf(
  taskId: string,
  server: string | null,
  { identify, shadow }: Required<Pick<Known, 'identify' | 'shadow'>>,
): Promise<{ service: MessagingService | null; shadowed: MessagingService | null }> {
  const found = server === null ? null : await identify(server)
  if (found === null || server === null || !(await shadow(taskId, server))) {
    return { service: found, shadowed: null }
  }
  return { service: null, shadowed: found }
}

/**
 * A call no adapter words: a proved service's in the generic form, an unknown server's read as a
 * message where it can be, any other in the generic form marked unrecognised.
 */
function otherWords(
  tool: string,
  input: Record<string, unknown>,
  {
    service,
    shadowed,
    unknown,
  }: { service: MessagingService | null; shadowed: MessagingService | null; unknown: ToolDeclaration | null },
): RequestPlain | null {
  if (service !== null && !addsHoldsOnly(service)) {
    return plainMcp(tool, input)
  }
  if (unknown !== null) {
    return withShadow(plainUnknown(tool, input, unknown), shadowed)
  }
  const generic = plainMcp(tool, input)
  return generic === null ? null : { ...generic, unrecognised: true }
}

/** A call's words led by why Seti does not recognise its server in this agent's folder. */
function withShadow(plain: RequestPlain | null, service: MessagingService | null): RequestPlain | null {
  if (plain === null || service === null) {
    return plain
  }
  return { ...plain, reading: [shadowNote(service), plain.reading ?? ''].join(' ').trim() }
}

/**
 * An MCP call in plain words: a call of a tool a messaging adapter's patterns name, when Seti
 * knows the server as that service by what it is, in the adapter's words, such as a Slack,
 * WhatsApp or Gmail send with the names Seti learned (null, so it shows as written, when the
 * adapter cannot account for it); a call of a server Seti does not recognise read as a message
 * where it can be; any other call, a look-alike server's included, in the tidy generic form,
 * marked unrecognised when Seti does not know its server as a messaging service. A server the
 * user marked reads every tool through its adapter, a tool they left unsorted as a send. A server
 * the agent's own folder sets up under that name is read as one Seti does not recognise.
 */
export async function plainCall(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
  { identify = messagingService, declare = declarationOf, shadow = shadowedFor }: Known = {},
): Promise<RequestPlain | null> {
  try {
    const [prefix, server = ''] = tool.split('__')
    const { service, shadowed } = await identityOf(taskId, prefix === 'mcp' ? server : null, { identify, shadow })
    const known =
      service === null ? undefined : await serviceWords(taskId, { server, service, declare, identify }, tool, input)
    if (known !== undefined) {
      return known
    }
    const unknown = prefix === 'mcp' && !OWN_SERVERS.has(server) ? declare(tool) : null
    return otherWords(tool, input, { service, shadowed, unknown })
  } catch (e) {
    process.stderr.write(`permissions: no plain words for ${tool}: ${e instanceof Error ? e.name : 'error'}\n`)
    return null
  }
}
