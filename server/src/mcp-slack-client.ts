import type { McpHostState, McpSlackClient, MessagingService } from '@seti/shared'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { fingerprint, userStdioServers, type HostEntry } from './mcp-host.js'
import { mcpToolPrefix, probedTools } from './mcp-off-context.js'
import { SLACK_CLIENT_SIGNATURE } from './policy/plain-slack-client.js'
import { mcpSlackClients } from './store/mcp-host.js'

/** Whether a server offers the tools of the Slack client Seti words. */
const looksLikeClient = (name: string, tools: (server: string) => readonly string[]) => {
  const offered = new Set(tools(name))
  return SLACK_CLIENT_SIGNATURE.every((tool) => offered.has(tool))
}

function markState(mark: string | undefined, entry: HostEntry): McpHostState {
  if (mark === undefined) {
    return 'off'
  }
  return mark === fingerprint(entry) ? 'on' : 'changed'
}

/**
 * The My Slack switch of each stdio server of the user's own config that offers the Slack
 * client's tools: off, on, or marked for a config entry that has changed since.
 */
export async function slackClientStates(
  entries: ReadonlyMap<string, HostEntry> = userStdioServers(),
  tools: (server: string) => readonly string[] = probedTools,
): Promise<McpSlackClient[]> {
  const marks = new Map((await mcpSlackClients.all()).map((row) => [row.name, row.fingerprint]))
  return [...entries.values()]
    .filter((entry) => marks.has(entry.name) || looksLikeClient(entry.name, tools))
    .map((entry) => ({ name: entry.name, state: markState(marks.get(entry.name), entry) }))
}

/**
 * Whether the user marked the server a tool call names as their Slack, for its config entry as it
 * reads now. Its name never counts; a changed command, argument or variable name drops the mark.
 */
export async function isMarkedSlackClient(
  server: string,
  entries: ReadonlyMap<string, HostEntry> = userStdioServers(),
): Promise<boolean> {
  const entry = [...entries.values()].find((each) => mcpToolPrefix(each.name) === `mcp__${server}__`)
  if (entry === undefined) {
    return false
  }
  const mark = (await mcpSlackClients.all()).find((row) => row.name === entry.name)
  return mark?.fingerprint === fingerprint(entry)
}

/** The service the user marked a server as, for its config entry as it reads now; null for none. */
export async function markedAs(
  server: string,
  entries: ReadonlyMap<string, HostEntry> = userStdioServers(),
): Promise<MessagingService | null> {
  return (await isMarkedSlackClient(server, entries)) ? 'slack-client' : null
}

/**
 * Marks a stdio server of the user's own config as their Slack, or clears the mark. Only the
 * user does: it decides which calls Seti words as Slack messages, so the EA and agents cannot.
 */
export async function setSlackClient(
  name: string,
  on: boolean,
  tools: (server: string) => readonly string[] = probedTools,
): Promise<McpSlackClient[]> {
  refuseDelegates('mark an MCP server as your Slack')
  const entry = userStdioServers().get(name)
  if (on && (entry === undefined || !looksLikeClient(name, tools))) {
    throw new HttpError(400, `${name} is not a stdio server of your user config that offers Slack's tools`)
  }
  if (on && entry !== undefined) {
    await mcpSlackClients.set(name, fingerprint(entry))
  } else if (!(await mcpSlackClients.remove(name))) {
    return slackClientStates(userStdioServers(), tools)
  }
  await audit.record({
    actor: 'user',
    kind: 'mcp.slack_client_changed',
    subject_type: 'mcp_server',
    subject_id: name,
    summary: `${on ? 'Marked' : 'Unmarked'} MCP server ${name} as your Slack`,
    detail: { server: name, on },
  })
  return slackClientStates(userStdioServers(), tools)
}
