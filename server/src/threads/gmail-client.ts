import type { McpTokens } from '../mcp-oauth.js'
import { GMAIL_HOST } from '../messaging/profiles.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { callGmailTool, GmailReadError } from './gmail-mcp.js'
import type { GmailSession } from './gmail-reader.js'

/** The host's sign-in to Google's Gmail MCP server; undefined while there is none. */
export const gmailLogin = (tokens: McpTokens = mcpTokens) =>
  tokens.logins().find((login) => login.url.hostname === GMAIL_HOST)

/** Reads with the host's Gmail sign-in; null without one, and throws when its token is unusable. */
export async function openHostGmail(tokens: McpTokens = mcpTokens): Promise<GmailSession | null> {
  const login = gmailLogin(tokens)
  if (login === undefined) {
    return null
  }
  const token = await tokens.tokenFor(login.url, (one) => one.key === login.key)
  if (token === null) {
    throw new GmailReadError("Seti could not refresh the host's Gmail sign-in; sign in again")
  }
  return {
    thread: async (id) =>
      callGmailTool({ url: login.url, token, name: 'get_thread', args: { threadId: id, messageFormat: 'PLAIN_TEXT' } }),
  }
}
