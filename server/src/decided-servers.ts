import type { NodeAnswer, ToolCall } from '@seti/shared'

type Listed = NodeAnswer<'tools.list'>['servers']

/** The servers whose every call the control plane decides itself, before the server sees it. */
export const decidedServers = (servers: Listed): ReadonlySet<string> =>
  new Set(servers.filter((server) => server.decided === true).map((server) => server.name))

/** True for a tool, named as the runtime names it, of a server the control plane decides. */
export const decidedTool = (decided: ReadonlySet<string>, tool: string): boolean =>
  [...decided].some((name) => tool.startsWith(`mcp__${name}__`))

/** True for a neutral call of a tool of a server the control plane decides. */
export const decidedCall = (decided: ReadonlySet<string>, call: ToolCall): boolean =>
  call.kind === 'mcp' && call.mcp !== undefined && decided.has(call.mcp.server)
