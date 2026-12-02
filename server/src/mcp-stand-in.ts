/** Claude Code's stand-in tools of an MCP server that needs a sign-in; Seti signs in instead. */
const SIGN_IN_TOOLS = ['authenticate', 'complete_authentication']

/** The server whose sign-in the tool starts, or null for any other tool. */
export function signInServer(tool: string): string | null {
  const [prefix, server, ...rest] = tool.split('__')
  return prefix === 'mcp' && server !== undefined && SIGN_IN_TOOLS.includes(rest.join('__')) ? server : null
}

export const signInMessage = (server: string) =>
  `The ${server} MCP server needs a sign-in, which only the user does, in Seti under Settings, MCP ` +
  'servers. Tell the user, carry on without it where you can, and end your turn if you cannot.'
