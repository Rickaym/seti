const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** A server's name without a plugin or claude.ai prefix and without a doubled half. */
export function shortServer(rawServer: string): string {
  const server = rawServer.replace(/^plugin_/, '').replace(/^claude_ai_/, '')
  const halves = server.split('_')
  const half = halves.length % 2 === 0 ? halves.length / 2 : 0
  const doubled = half > 0 && halves.slice(0, half).join('_') === halves.slice(half).join('_')
  return doubled ? halves.slice(0, half).join('_') : server
}

/** `plugin_slack_slack` reads as `Slack`, and `claude_ai_Google_Drive` as `Google Drive`. */
export function serverDisplayName(rawServer: string): string {
  return capitalize(shortServer(rawServer).replace(/_/g, ' '))
}

/** The display name of the server an MCP tool call goes to; null for a call that is not one. */
export function mcpServerLabel(tool: string): string | null {
  const [prefix, server, ...rest] = tool.split('__')
  return prefix === 'mcp' && server !== undefined && rest.length > 0 ? serverDisplayName(server) : null
}

/** An MCP call as its Details show it: the server's display name, the tool, then its arguments. */
export function mcpCallDetails(tool: string, input: string): string | null {
  const label = mcpServerLabel(tool)
  return label === null ? null : `Server: ${label}\n${tool}\n${input}`
}
