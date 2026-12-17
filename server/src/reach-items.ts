import {
  awsRoleName,
  reachWhy,
  type AccessItem,
  type AccessKind,
  type McpSessionState,
  type ReachItem,
  type ReachSource,
  type ReachWhy,
} from '@seti/shared'
import { hostItem, NO_LEVER, reachItem, switchOf, type ReachFacts } from './reach-facts.js'

/** How the setup note of an agent another agent started names an item its starter lacked. */
const HELD_LABEL: Readonly<Record<AccessKind, ((name: string) => string) | null>> = {
  ssh: (name) => `SSH ${name}`,
  nethost: (name) => `Network host ${name}`,
  aws: () => 'AWS',
  mcp: (name) => `MCP ${name}`,
  plugin: (name) => `plugin ${name}`,
  pack: null,
}

const keyOf = (item: AccessItem) => (item.kind === 'aws' ? 'aws' : `${item.kind}:${item.id}`)

const sourceOf = (item: AccessItem): ReachSource => {
  if (item.override !== null) {
    return 'own'
  }
  return item.credential === null ? 'default' : 'credential'
}

function heldByStarter(facts: ReachFacts, item: AccessItem): boolean {
  const label = HELD_LABEL[item.kind]
  const held = facts.task.delegated_by === null ? [] : (facts.task.setup?.withheld ?? [])
  return label !== null && held.some((line) => line.startsWith(`${label(item.name)}: `))
}

/** Why a switch is off: where its state comes from. */
function offWhy(facts: ReachFacts, item: AccessItem): ReachWhy {
  switch (sourceOf(item)) {
    case 'own':
      return reachWhy(heldByStarter(facts, item) ? 'held_by_starter' : 'own_off')
    case 'credential':
      return reachWhy('credential_off', facts.access.profile.name)
    case 'default':
    case 'fixed':
      return reachWhy('default_off')
  }
}

/** Agents propose turning these on with a Seti command; SSH hosts and AWS stay the user's. */
const ASKS: readonly AccessKind[] = ['mcp', 'plugin', 'pack']

/** An access item by its switch alone: on, or off with where that comes from. */
function switchItem(facts: ReachFacts, item: AccessItem, group: ReachItem['group']): ReachItem {
  const tool = ASKS.includes(item.kind)
  return reachItem({
    key: keyOf(item),
    group,
    name: item.name,
    detail: item.detail,
    state: item.enabled ? 'on' : 'off',
    source: sourceOf(item),
    why: item.enabled ? null : offWhy(facts, item),
    lever: switchOf(keyOf(item)),
    agent_ask: tool && !item.enabled ? 'command' : null,
    ea_may: tool,
  })
}

function sshItem(facts: ReachFacts, item: AccessItem): ReachItem {
  if (facts.isolation === 'none') {
    return hostItem(facts, { key: keyOf(item), group: 'keys', name: item.name, detail: item.detail })
  }
  const base = switchItem(facts, item, 'keys')
  if (facts.isolation === 'open') {
    const why = reachWhy('ssh_on_host_network')
    return { ...base, state: 'off', source: 'fixed', why, lever: switchOf('host_network'), agent_ask: null }
  }
  return item.enabled && item.missing_key.length > 0
    ? {
        ...base,
        state: 'limited',
        why: reachWhy('missing_key', item.missing_key.join(', ')),
        lever: { kind: 'page', page: 'credentials' },
      }
    : base
}

function awsReach(facts: ReachFacts, item: AccessItem): ReachItem {
  const { aws } = facts.access
  const base = switchItem(facts, item, 'keys')
  switch (aws.state) {
    case 'host':
      return hostItem(facts, { key: 'aws', group: 'keys', name: item.name })
    case 'no_role':
      return {
        ...base,
        state: item.enabled ? 'limited' : 'off',
        why: reachWhy('no_role'),
        lever: { kind: 'page', page: 'credentials' },
      }
    case 'on':
      return { ...base, detail: `${awsRoleName(aws.role)} (${aws.region})`, used: facts.routeUse.get('aws') ?? null }
    case 'off':
      return base
  }
}

/** Why an enabled server does not work in the agent's last session, or null when it does. */
function sessionWhy(name: string, session: McpSessionState): Pick<ReachItem, 'why' | 'lever'> | null {
  if (session.plugin_off !== undefined) {
    return { why: reachWhy('plugin_off', session.plugin_off.name), lever: switchOf(`plugin:${session.plugin_off.id}`) }
  }
  if (session.sign_in !== 'none') {
    return {
      why: reachWhy(session.sign_in === 'again' ? 'sign_in_expired' : 'sign_in'),
      lever: { kind: 'sign_in', server: name },
    }
  }
  if (session.status === 'not_in_sandbox') {
    return { why: reachWhy('values_outside'), lever: { kind: 'page', page: 'mcp' } }
  }
  if (session.status === 'connected' || session.status === 'pending') {
    return null
  }
  return { why: reachWhy('not_connected'), lever: { kind: 'page', page: 'mcp' } }
}

/** The usage roll-up's name for a server, as runtimes spell it in a tool's name. */
const usageName = (name: string) => name.replace(/[^\w-]/g, '_')

function mcpReach(facts: ReachFacts, item: AccessItem): ReachItem {
  const base = { ...switchItem(facts, item, 'tools'), used: facts.mcpUse.get(usageName(item.name)) ?? null }
  if (!item.enabled) {
    return base
  }
  if (item.unusable !== null) {
    return { ...base, state: 'limited', why: reachWhy('runtime_lacks', item.unusable), lever: NO_LEVER }
  }
  const problem = item.session === null ? null : sessionWhy(item.name, item.session)
  return problem === null ? base : { ...base, state: 'limited', ...problem }
}

/**
 * A network host: this machine's own reach outside the sandbox or on Host network, else its
 * switch; one switched on reads limited, since Seti does not carry raw connections to it yet.
 */
function networkHostItem(facts: ReachFacts, item: AccessItem): ReachItem {
  if (facts.isolation === 'none') {
    return hostItem(facts, { key: keyOf(item), group: 'network', name: item.name, detail: item.detail })
  }
  const base = switchItem(facts, item, 'network')
  if (facts.isolation === 'open') {
    return { ...base, state: 'host', source: 'fixed', why: reachWhy('host_network'), lever: switchOf('host_network') }
  }
  return item.enabled ? { ...base, state: 'limited', why: reachWhy('net_not_carried'), lever: NO_LEVER } : base
}

/** The network hosts the user defined, for the Network group. */
export const networkHostItems = (facts: ReachFacts): ReachItem[] =>
  facts.access.items.filter((item) => item.kind === 'nethost').map((item) => networkHostItem(facts, item))

/** The agent's SSH hosts and AWS, for the Keys group. */
export function keyItems(facts: ReachFacts): ReachItem[] {
  const items = facts.access.items
  return [
    ...items.filter((item) => item.kind === 'aws').map((item) => awsReach(facts, item)),
    ...items.filter((item) => item.kind === 'ssh').map((item) => sshItem(facts, item)),
  ]
}

/** MCP servers, plugins and context packs. */
export function toolItems(facts: ReachFacts): ReachItem[] {
  const items = facts.access.items
  return [
    ...items.filter((item) => item.kind === 'mcp').map((item) => mcpReach(facts, item)),
    ...items.filter((item) => item.kind === 'plugin').map((item) => switchItem(facts, item, 'tools')),
    ...items.filter((item) => item.kind === 'pack').map((item) => switchItem(facts, item, 'tools')),
  ]
}
