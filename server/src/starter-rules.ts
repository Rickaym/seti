import {
  isMarkedService,
  serverDisplayName,
  SHARED_TOOL_SERVER,
  STARTER_BEHAVIORS,
  type ApplyStarterRulesInput,
  type McpServer,
  type MessagingService,
  type PermissionRule,
  type StarterRuleSet,
} from '@seti/shared'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { userSettingsRules } from './inherited-rules.js'
import { messagingService } from './mcp-identity.js'
import { addRuleSet } from './permission-rules.js'
import { snakeName } from './policy/send-fields.js'
import { writingTools } from './review-coverage.js'
import { ruleEffects } from './rule-effects.js'
import { permissionRules } from './store/permissions.js'
import { starterDeclines } from './store/starter-rules.js'
import { toolServers } from './tool-servers.js'

type Identify = (server: string) => Promise<MessagingService | null>

/** Seti's own servers, whose tools its own rules and guards cover. */
const OWN_SERVERS = new Set(['mcp__seti', `mcp__${SHARED_TOOL_SERVER}`])

/** A tool rule a review rule may name. */
const TOOL_RULE = /^mcp__[\w-]+$/

/** Name words that say a tool deletes, for a server that annotates none of its tools. */
const DELETE_WORDS = new Set(['delete', 'remove', 'destroy', 'purge', 'erase', 'wipe', 'trash'])

const RULES_ARE_THE_USERS = 'apply or decline starter rules'

const annotates = (server: McpServer) => server.tools.some((t) => t.read_only || t.destructive || t.open_world)

const namedDelete = (tool: string) =>
  snakeName(tool)
    .split('_')
    .some((word) => DELETE_WORDS.has(word))

/** Whether a rule names the server or one of its tools. */
const namesServer = (rule: string, server: string) => rule === server || rule.startsWith(`${server}__`)

type Placed = Pick<StarterRuleSet, 'allow' | 'review' | 'ask'>

/** Where each tool lands for a server identified as this service, or as none. */
async function placeTools(
  server: string,
  found: McpServer,
  service: MessagingService | null,
  servers: ReadonlyMap<string, McpServer>,
): Promise<Placed> {
  const tools = found.tools
    .map((tool) => ({ name: tool.name, rule: `${server}__${tool.name}` }))
    .filter((tool) => TOOL_RULE.test(tool.rule))
  const known = await ruleEffects(
    tools.map((tool) => tool.rule),
    async () => Promise.resolve(service),
    servers,
  )
  const effects = new Map(known.map((one) => [one.rule, one.effect]))
  const deletes = new Set(found.tools.filter((tool) => tool.destructive && !tool.read_only).map((tool) => tool.name))
  const writing = new Set(writingTools(found, server).map((tool) => tool.rule))
  const byName = !annotates(found)
  const set: Placed = { allow: [], review: [], ask: [] }
  for (const tool of tools) {
    if (deletes.has(tool.name) || (byName && namedDelete(tool.name))) {
      set.ask.push(tool.rule)
    } else if (effects.get(tool.rule) === 'sends') {
      set.review.push(tool.rule)
    } else if (!writing.has(tool.rule)) {
      set.allow.push(tool.rule)
    }
  }
  return set
}

/**
 * The starter set of one server from its own tools, or null when none of them sends: deletes (by
 * annotation, or by name when the server annotates nothing) ask, sends (as the recognised
 * service's table or the tool's declaration says) are reviewed, and reads are allowed. A server
 * the user marked allows only what its offer would allow unmarked, so a mark allows nothing new.
 */
async function starterSetOf(
  server: string,
  found: McpServer,
  identify: Identify,
  servers: ReadonlyMap<string, McpServer>,
): Promise<StarterRuleSet | null> {
  const service = await identify(server.slice('mcp__'.length))
  const set = await placeTools(server, found, service, servers)
  if (set.review.length === 0) {
    return null
  }
  if (isMarkedService(service)) {
    const plain = await placeTools(server, found, null, servers)
    const cap = new Set(plain.review.length === 0 ? [] : plain.allow)
    set.allow = set.allow.filter((rule) => cap.has(rule))
  }
  const placed = set.allow.length + set.review.length + set.ask.length
  return {
    server,
    label: serverDisplayName(server.slice('mcp__'.length)),
    recognised_as: service,
    ...set,
    left: found.tools.length - placed,
  }
}

/** What decides the offers: the probed servers, who they are, the rules there are and declines. */
export interface OfferSources {
  servers: ReadonlyMap<string, McpServer>
  identify: Identify
  /** Every rule's text: every agent's, each agent's own and the user's Claude Code settings. */
  rules: readonly string[]
  declined: readonly string[]
}

/** One starter set per sending server that no rule names and the user did not decline. */
export async function starterOffers(sources: OfferSources): Promise<StarterRuleSet[]> {
  const sets: StarterRuleSet[] = []
  for (const [server, found] of sources.servers) {
    const skip =
      OWN_SERVERS.has(server) ||
      sources.declined.includes(server) ||
      sources.rules.some((rule) => namesServer(rule, server))
    const set = skip ? null : await starterSetOf(server, found, sources.identify, sources.servers)
    if (set !== null) {
      sets.push(set)
    }
  }
  return sets.toSorted((a, b) => a.label.localeCompare(b.label))
}

/** The starter sets on offer now. */
export async function starterRuleSets(): Promise<StarterRuleSet[]> {
  return starterOffers({
    servers: toolServers(),
    identify: messagingService,
    rules: [...(await permissionRules.texts()), ...userSettingsRules().map((rule) => rule.rule)],
    declined: await starterDeclines.list(),
  })
}

const sameRules = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((rule, at) => rule === b[at])

const counted = (set: StarterRuleSet) =>
  STARTER_BEHAVIORS.filter((behavior) => set[behavior].length > 0)
    .map((behavior) => `${String(set[behavior].length)} ${behavior}`)
    .join(', ')

/**
 * Applies the set the user read, as global rules in one step, while Seti still offers exactly
 * that set; only the user does this.
 */
export async function applyStarterRules(input: ApplyStarterRulesInput): Promise<PermissionRule[]> {
  refuseDelegates(RULES_ARE_THE_USERS)
  const offer = (await starterRuleSets()).find((set) => set.server === input.server)
  if (offer === undefined) {
    throw new HttpError(
      404,
      'Seti offers no starter rules for this server now: a rule names it, they were declined, or no probe lists a send of it',
    )
  }
  if (STARTER_BEHAVIORS.some((behavior) => !sameRules(offer[behavior], input[behavior]))) {
    throw new HttpError(409, "This server's starter rules changed since they were shown; read them again")
  }
  const rules = await addRuleSet(
    STARTER_BEHAVIORS.flatMap((behavior) => offer[behavior].map((rule) => ({ behavior, rule }))),
  )
  await audit.record({
    actor: 'user',
    kind: 'system.starter_rules_applied',
    subject_type: 'system',
    summary: `Applied the starter rules for ${offer.label}: ${counted(offer)}`,
    detail: {
      server: offer.server,
      allow: offer.allow.length,
      review: offer.review.length,
      ask: offer.ask.length,
    },
  })
  return rules
}

/** Declines a server's starter set, so Seti offers it no more; only the user does this. */
export async function declineStarterRules(server: string): Promise<void> {
  refuseDelegates(RULES_ARE_THE_USERS)
  if (await starterDeclines.add(server)) {
    await audit.record({
      actor: 'user',
      kind: 'system.starter_rules_declined',
      subject_type: 'system',
      summary: `Declined the starter rules for ${serverDisplayName(server.slice('mcp__'.length))}`,
      detail: { server },
    })
  }
}
