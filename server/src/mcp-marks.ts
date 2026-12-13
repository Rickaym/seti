import {
  clip,
  isModService,
  modServiceParts,
  type MarkChoice,
  type MarkFields,
  type McpHostState,
  type McpMark,
  type McpMarkInput,
  type McpModChoice,
  type McpTool,
} from '@seti/shared'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { provedService } from './mcp-identity.js'
import { markEntries, type MarkEntry } from './mcp-mark-entries.js'
import { mcpToolPrefix } from './mcp-off-context.js'
import { modMessagingAdapters } from './messaging/mod-adapters.js'
import { suggestFields, suggestKind } from './messaging/suggest.js'
import { SLACK_CLIENT_SIGNATURE } from './policy/plain-slack-client.js'
import { declaredProperties, type DeclaredProperty } from './policy/send-fields.js'
import { mcpMarks, type MarkRow } from './store/mcp-host.js'
import { declarationOf } from './tool-declarations.js'
import { serverRule, toolServers } from './tool-servers.js'

/** The tools a server's newest probe lists, by its config name. */
type OfferedTools = (name: string) => readonly McpTool[]

const probedServerTools: OfferedTools = (name) => toolServers().get(serverRule(name))?.tools ?? []

/** The server name a config entry's tool calls carry. */
const serverOf = (name: string) => mcpToolPrefix(name).slice('mcp__'.length, -'__'.length)

/** Whether a server offers the tools of the Slack client Seti words in full. */
const looksLikeClient = (offered: readonly McpTool[]) => {
  const names = new Set(offered.map((tool) => tool.name))
  return SLACK_CLIENT_SIGNATURE.every((tool) => names.has(tool))
}

function stateOf(mark: MarkRow | undefined, entry: MarkEntry): McpHostState {
  if (mark === undefined) {
    return 'off'
  }
  return mark.fingerprint === entry.fingerprint ? 'on' : 'changed'
}

/** The arguments the server's tools declare where Seti saw them listed, each name once. */
function declaredArguments(name: string, offered: readonly McpTool[]): DeclaredProperty[] {
  const all = offered.flatMap(
    (tool) => declaredProperties(declarationOf(`${serverRule(name)}__${tool.name}`).schema) ?? [],
  )
  return all.filter((property, at) => all.findIndex((one) => one.name === property.name) === at)
}

/** The running mod adapters a server can be treated as. */
const modChoices = (): McpModChoice[] =>
  modMessagingAdapters.list().map((entry) => ({
    service: entry.service,
    label: entry.declared.label,
    mod: entry.modName,
    sends: [...entry.declared.tools.send],
    reaches: [...entry.reaches],
    posts: entry.posts,
  }))

function viewOf(entry: MarkEntry, mark: MarkRow | undefined, offered: readonly McpTool[]): McpMark {
  const properties = declaredArguments(entry.name, offered)
  return {
    mod_choices: modChoices(),
    name: entry.name,
    state: stateOf(mark, entry),
    service: mark?.service ?? null,
    tools: mark?.tools ?? null,
    fields: mark?.fields ?? {},
    client: entry.stdio && looksLikeClient(offered),
    offered: offered.map((tool) => ({
      name: tool.name,
      description: clip(tool.description, 300),
      suggested: suggestKind(tool),
    })),
    arguments: properties.map((property) => property.name),
    suggested_fields: suggestFields(properties),
  }
}

/**
 * Each server of the user's own config that the user may treat as a messaging service, with its
 * mark: every one Seti does not already prove by where it connects or what it runs.
 */
export async function markStates(
  entries: ReadonlyMap<string, MarkEntry> = markEntries(),
  offered: OfferedTools = probedServerTools,
): Promise<McpMark[]> {
  const marks = new Map((await mcpMarks.all()).map((row) => [row.name, row]))
  const shown: McpMark[] = []
  for (const entry of entries.values()) {
    if ((await provedService(serverOf(entry.name))) === null) {
      shown.push(viewOf(entry, marks.get(entry.name), offered(entry.name)))
    }
  }
  return shown
}

/** The servers marked as the user's Slack client whose entries still read as when marked. */
export async function markedSlackClients(entries: ReadonlyMap<string, MarkEntry> = markEntries()): Promise<string[]> {
  return (await mcpMarks.all())
    .filter((row) => row.service === 'slack-client' && row.fingerprint === entries.get(row.name)?.fingerprint)
    .map((row) => row.name)
}

const WHAT = 'treat an MCP server as a messaging service'

const SERVICE_WORDS: Readonly<Record<Exclude<MarkChoice, `mod:${string}`>, string>> = {
  'slack-client': 'your Slack',
  slack: 'Slack',
  mail: 'mail',
  whatsapp: 'WhatsApp',
}

const serviceWords = (service: MarkChoice) =>
  isModService(service) ? `the ${modServiceParts(service).mod} mod's service` : SERVICE_WORDS[service]

/** Records a change of a mark as its service and server, never a tool's name or an argument. */
async function auditMark(name: string, service: MarkChoice, on: boolean): Promise<void> {
  const client = service === 'slack-client'
  const words = serviceWords(service)
  const marked = client ? `Marked MCP server ${name} as ${words}` : `Treated MCP server ${name} as ${words}`
  const unmarked = client
    ? `Unmarked MCP server ${name} as ${words}`
    : `Stopped treating MCP server ${name} as ${words}`
  await audit.record({
    actor: 'user',
    kind: 'mcp.mark_changed',
    subject_type: 'mcp_server',
    subject_id: name,
    summary: on ? marked : unmarked,
    detail: { server: name, service, on },
  })
}

/** Only the names a field map gives, each part at most once. */
const fieldsOf = (input: McpMarkInput): MarkFields =>
  'fields' in input ? Object.fromEntries(Object.entries(input.fields).filter(([, value]) => value !== undefined)) : {}

/**
 * Marks a server of the user's own config as a messaging service, pinned to its entry as it reads
 * now. Only the user does: it decides how Seti reads the server's calls, so the EA, agents and
 * mods are refused. A server Seti already proves cannot be marked, only a stdio server that
 * offers the Slack client's tools can be the Slack client, and a mod's service only while it
 * runs.
 */
export async function setMark(name: string, input: McpMarkInput, offered: OfferedTools = probedServerTools) {
  refuseDelegates(WHAT)
  const entry = markEntries().get(name)
  if (entry === undefined) {
    throw new HttpError(400, `${name} is not a server of your user config`)
  }
  if ((await provedService(serverOf(name))) !== null) {
    throw new HttpError(400, `Seti already recognises ${name} by where it connects or what it runs`)
  }
  if (input.service === 'slack-client' && !(entry.stdio && looksLikeClient(offered(name)))) {
    throw new HttpError(400, `${name} is not a stdio server of your user config that offers Slack's tools`)
  }
  if (isModService(input.service) && !modMessagingAdapters.has(input.service)) {
    throw new HttpError(400, `No running mod reads ${input.service}; turn its mod on first`)
  }
  const tools = 'tools' in input ? input.tools : null
  await mcpMarks.set({ name, fingerprint: entry.fingerprint, service: input.service, tools, fields: fieldsOf(input) })
  await auditMark(name, input.service, true)
  return markStates(markEntries(), offered)
}

/** Removes the user's mark of a server, which then reads as any server Seti does not recognise. */
export async function clearMark(name: string, offered: OfferedTools = probedServerTools): Promise<McpMark[]> {
  refuseDelegates(WHAT)
  const mark = (await mcpMarks.all()).find((row) => row.name === name)
  if (mark !== undefined && (await mcpMarks.remove(name))) {
    await auditMark(name, mark.service, false)
  }
  return markStates(markEntries(), offered)
}
