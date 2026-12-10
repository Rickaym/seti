import { isRecord, type McpServer } from '@seti/shared'
import type { ToolDeclaration } from './policy/send-reading.js'
import { serverRule, toolServers } from './tool-servers.js'

/** A tool as an MCP server lists it: its name, description, input schema and annotations. */
interface ListedTool {
  name: string
  description?: unknown
  inputSchema?: unknown
  annotations?: unknown
}

/** The newest listing of each tool Seti saw a server list in full, by its call name. */
const listed = new Map<string, ListedTool>()

/** Keeps the tools a server Seti serves an agent listed, so a request can read their schemas. */
export function noteListedTools(server: string, tools: readonly ListedTool[]): void {
  for (const tool of tools) {
    listed.set(`${serverRule(server)}__${tool.name}`, tool)
  }
}

const readOnlyHint = (tool: ListedTool | undefined): boolean | null =>
  tool === undefined || !isRecord(tool.annotations) ? null : tool.annotations.readOnlyHint === true

/**
 * What Seti knows of an MCP tool from what its server listed: the probe's description and
 * annotations, and the input schema where Seti served the server itself. Empty for a tool no
 * listing named; the reading then uses only its name and the call's own arguments.
 */
export function declarationOf(tool: string, servers: ReadonlyMap<string, McpServer> = toolServers()): ToolDeclaration {
  const [, server = '', ...rest] = tool.split('__')
  const name = rest.join('__')
  const probed = servers.get(`mcp__${server}`)?.tools.find((one) => one.name === name)
  const own = listed.get(tool)
  const ownDescription = typeof own?.description === 'string' ? own.description : ''
  return {
    name,
    description: probed?.description ?? ownDescription,
    readOnly: probed === undefined ? readOnlyHint(own) : probed.read_only,
    schema: own?.inputSchema ?? null,
    seen: probed !== undefined || own !== undefined,
  }
}
