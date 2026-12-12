import type { McpServer, RuleEffect, RuleEffectOf } from '@seti/shared'
import { messagingService, type MessagingService } from './mcp-identity.js'
import { adapterCallKind, messagingAdapter } from './messaging/registry.js'
import { gmailSends } from './policy/plain-gmail-table.js'
import { slackClientSends } from './policy/plain-slack-client.js'
import { slackSends } from './policy/plain-slack.js'
import { declaresSend } from './policy/send-reading.js'
import { declarationOf } from './tool-declarations.js'
import { toolServers } from './tool-servers.js'

type Identify = (server: string) => Promise<MessagingService | null>

/** Whether the service's adapter or its entries know the rule's tool as a send. */
function sendsBy(service: MessagingService | null, rule: string): boolean {
  const adapter = messagingAdapter(service)
  if (adapter !== null) {
    return adapterCallKind(adapter, rule) === 'send'
  }
  return (
    (service === 'slack' && slackSends(rule)) ||
    (service === 'slack-client' && slackClientSends(rule)) ||
    (service === 'gmail' && gmailSends(rule))
  )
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
 * What Seti already knows each MCP tool rule does: a send from its adapter's patterns or its
 * Slack or Gmail entries when the server is known as that service, a send a listed tool of any
 * other server declares, or a delete from the server's own annotations. A rule for a tool no
 * probe or listing named gets no entry.
 */
export async function ruleEffects(
  rules: readonly string[],
  identify: Identify = messagingService,
  servers: ReadonlyMap<string, McpServer> = toolServers(),
): Promise<RuleEffectOf[]> {
  const services = new Map<string, MessagingService | null>()
  const found: RuleEffectOf[] = []
  for (const rule of rules) {
    const [prefix, server = '', ...rest] = rule.split('__')
    const tool = rest.join('__')
    if (prefix !== 'mcp' || server === '' || tool === '' || rule.includes('(')) {
      continue
    }
    const service = services.has(server) ? (services.get(server) ?? null) : await identify(server)
    services.set(server, service)
    const sends = service === null ? declaresSend(declarationOf(rule, servers)) : sendsBy(service, rule)
    const effect = effectOf(sends, deletes(servers, server, tool))
    if (effect !== null) {
      found.push({ rule, effect })
    }
  }
  return found
}
