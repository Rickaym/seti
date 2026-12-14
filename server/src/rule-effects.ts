import {
  sortedOutsideSeti,
  type McpServer,
  type MessagingAdapter,
  type RuleEffect,
  type RuleEffectOf,
} from '@seti/shared'
import { messagingService, serviceAdapter, type MessagingService } from './mcp-identity.js'
import { adapterCallKind } from './messaging/registry.js'
import { declaresSend, type ToolDeclaration } from './policy/send-reading.js'
import { declarationOf } from './tool-declarations.js'
import { toolServers } from './tool-servers.js'

type Identify = (server: string) => Promise<MessagingService | null>

/**
 * Whether the adapter names the rule's tool as a send; on a server the user sorted, also any tool
 * that declares a send, so their sorting never takes a send away.
 */
function sendsBy(adapter: MessagingAdapter | null, rule: string, declaration: () => ToolDeclaration): boolean {
  if (adapter === null) {
    return false
  }
  return adapterCallKind(adapter, rule) === 'send' || (sortedOutsideSeti(adapter) && declaresSend(declaration()))
}

/** The tool's own MCP annotations mark it destructive, and not read-only. */
const deletes = (servers: ReadonlyMap<string, McpServer>, server: string, tool: string) =>
  servers.get(`mcp__${server}`)?.tools.some((each) => each.name === tool && each.destructive && !each.read_only) ===
  true

function effectOf(sends: boolean, destructive: boolean): RuleEffect | null {
  if (sends) {
    return 'sends'
  }
  return destructive ? 'deletes' : null
}

/**
 * What Seti already knows each MCP tool rule does: a send from its adapter's patterns when the
 * server is known as that service (any tool the user left unsorted or that declares a send, on a
 * server they marked), a send a listed tool of any other server declares, or a delete from the
 * server's own annotations. A rule for a tool no probe or listing named gets no entry.
 */
export async function ruleEffects(
  rules: readonly string[],
  identify: Identify = messagingService,
  servers: ReadonlyMap<string, McpServer> = toolServers(),
): Promise<RuleEffectOf[]> {
  const adapters = new Map<string, MessagingAdapter | null>()
  const found: RuleEffectOf[] = []
  for (const rule of rules) {
    const [prefix, server = '', ...rest] = rule.split('__')
    const tool = rest.join('__')
    if (prefix !== 'mcp' || server === '' || tool === '' || rule.includes('(')) {
      continue
    }
    const adapter = adapters.has(server)
      ? (adapters.get(server) ?? null)
      : await serviceAdapter(server, await identify(server))
    adapters.set(server, adapter)
    const declaration = () => declarationOf(rule, servers)
    const sends = adapter === null ? declaresSend(declaration()) : sendsBy(adapter, rule, declaration)
    const effect = effectOf(sends, deletes(servers, server, tool))
    if (effect !== null) {
      found.push({ rule, effect })
    }
  }
  return found
}
