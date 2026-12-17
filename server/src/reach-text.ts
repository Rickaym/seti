import {
  REACH_PAGE_LABELS,
  type AgentReach,
  type ReachGroup,
  type ReachIsolation,
  type ReachItem,
  type ReachLever,
  type ReachReason,
  type SetiControlLevel,
} from '@seti/shared'

/** Whose access a line speaks of: the reader's own in its prompt, or the agent's in a tool. */
type Whose = 'your' | "the agent's"

/** Where the user pulls a lever; null where nothing helps, and never to leave the sandbox. */
function userWhere(lever: ReachLever, isolation: ReachIsolation, whose: Whose): string | null {
  switch (lever.kind) {
    case 'switch':
      return lever.key === 'sandbox' && isolation === 'closed' ? null : `in ${whose} access`
    case 'page':
      return `in Settings, ${REACH_PAGE_LABELS[lever.page]}`
    case 'allow_host':
      return 'with Allow host'
    case 'add_folder':
      return `with Add folder in ${whose} settings`
    case 'sign_in':
      return `by signing in to ${lever.server}`
    case 'none':
      return null
  }
}

const ACCESS_KINDS = new Set(['mcp', 'plugin', 'pack'])

/** The Seti command line an agent proposes for an item, for request_change kind command. */
function commandLine(item: ReachItem): string | null {
  const key = item.lever.kind === 'switch' ? item.lever.key : item.key
  if (key === 'docker') {
    return '/seti:access docker on'
  }
  const kind = key.split(':')[0] ?? ''
  return ACCESS_KINDS.has(kind) ? `/seti:access ${kind} ${item.name} on` : null
}

/** The request an agent files for an item, or null when it cannot ask at its Seti control level. */
function askOf(item: ReachItem, level: SetiControlLevel): string | null {
  const ask = level === 'off' ? null : item.agent_ask
  if (ask !== 'command') {
    return ask === null ? null : `request_change, kind ${ask}`
  }
  const line = commandLine(item)
  return line === null ? null : `request_change, kind command: ${line}`
}

/** How the agent gets an item in its prompt: its own request where it may ask, else the user. */
function promptHow(item: ReachItem, isolation: ReachIsolation, level: SetiControlLevel): string | null {
  const ask = askOf(item, level)
  if (ask !== null) {
    return `Ask with ${ask}.`
  }
  const where = userWhere(item.lever, isolation, 'your')
  return where === null ? null : `If you need it, say why in your message; the user changes it ${where}.`
}

/**
 * Reasons that change only with settings. The prompt is part of the session's setup key, so a
 * reason that moves with a session's reports, refusals or other agents would restart sessions.
 */
const STEADY: ReadonlySet<ReachReason> = new Set([
  'default_off',
  'credential_off',
  'own_off',
  'held_by_starter',
  'no_token',
  'no_role',
  'missing_key',
  'no_login',
  'runtime_lacks',
  'not_http',
  'net_not_carried',
  'host_service',
  'read_only',
  'control_level',
  'worker_starts_none',
  'sandbox_off',
  'sandbox_off_here',
  'host_network',
  'ssh_on_host_network',
  'no_tcp_bind',
  'cloud_identity',
])

/** Off and limited items an agent is told about: tools that are only off wait in CHG-11's list. */
function offRank(item: ReachItem): number | null {
  if (item.why === null || !STEADY.has(item.why.code)) {
    return null
  }
  if (item.state === 'limited') {
    return 0
  }
  if (item.state !== 'off' || item.key.startsWith('mcp:')) {
    return null
  }
  return item.group === 'tools' ? 2 : 1
}

/** A name the prompt spells out: plain characters only, so nothing like a URL or a token shows. */
const PLAIN_NAME = /^[\w .:@-]{1,80}$/

const LINES_MAX = 8

/** The record's items the agent cannot use now, the most useful first, and how many past the cap. */
export function reachOffItems(reach: AgentReach): { shown: ReachItem[]; more: number } {
  const ranked = reach.items
    .map((item) => ({ item, rank: offRank(item) }))
    .filter((entry): entry is { item: ReachItem; rank: number } => entry.rank !== null)
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ item }) => item)
  const plain = ranked.filter((item) => PLAIN_NAME.test(item.name)).slice(0, LINES_MAX)
  return { shown: plain, more: ranked.length - plain.length }
}

/** One item as a line the agent reads: its name, Seti's reason and how to get it. */
export function reachLine(item: ReachItem, isolation: ReachIsolation, level: SetiControlLevel): string {
  const why = item.why === null ? [] : [`${item.why.text}.`]
  const how = promptHow(item, isolation, level)
  return [`${item.name}:`, ...why, ...(how === null ? [] : [how])].join(' ')
}

/** Who changes an item not plainly on, and how the agent asks for it. */
function leverWords(item: ReachItem, isolation: ReachIsolation, level: SetiControlLevel) {
  if (item.state === 'on') {
    return {}
  }
  const where = userWhere(item.lever, isolation, "the agent's")
  const ask = askOf(item, level)
  return { ...(where === null ? {} : { lever: `the user, ${where}` }), ...(ask === null ? {} : { ask }) }
}

/** The record as the agents' agent_access tool returns it; `level` is the agent's own. */
export function reachForAgent(reach: AgentReach, level: SetiControlLevel) {
  const groups = new Map<ReachGroup, object[]>()
  for (const item of reach.items) {
    const entry = {
      name: item.name,
      state: item.state,
      ...(item.detail === null ? {} : { detail: item.detail }),
      source: item.source,
      ...(item.why === null ? {} : { why: item.why.text }),
      ...leverWords(item, reach.isolation, level),
      ...(item.used === null ? {} : { used: item.used }),
    }
    groups.set(item.group, [...(groups.get(item.group) ?? []), entry])
  }
  return {
    task_id: reach.task_id,
    isolation: reach.isolation,
    days: reach.days,
    counting_since: reach.counting_since,
    groups: [...groups].map(([group, items]) => ({ group, items })),
    reached: reach.reached,
    sockets: reach.sockets,
  }
}
