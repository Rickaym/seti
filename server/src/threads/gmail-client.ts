import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { isRecord } from '@seti/shared'
import { GMAIL_HOST } from '../mcp-identity.js'
import type { McpTokens } from '../mcp-oauth.js'
import { mcpTokens } from '../sandbox-mcp.js'
import type { GmailSession } from './gmail-reader.js'

/** The host's sign-in to Google's Gmail MCP server; undefined while there is none. */
export const gmailLogin = (tokens: McpTokens = mcpTokens) =>
  tokens.logins().find((login) => login.url.hostname === GMAIL_HOST)

/** A tool answer's JSON: its structured content, else its first text read as JSON. */
function answerOf(result: unknown): unknown {
  if (!isRecord(result)) {
    return null
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent
  }
  const first = Array.isArray(result.content) ? (result.content as unknown[])[0] : undefined
  if (!isRecord(first) || typeof first.text !== 'string') {
    return null
  }
  try {
    return JSON.parse(first.text) as unknown
  } catch {
    return null
  }
}

/** A session with the Gmail MCP server on the host's sign-in; null without a usable sign-in. */
export async function openHostGmail(tokens: McpTokens = mcpTokens): Promise<GmailSession | null> {
  const login = gmailLogin(tokens)
  const token = login === undefined ? null : await tokens.tokenFor(login.url, (one) => one.key === login.key)
  if (login === undefined || token === null) {
    return null
  }
  const client = new Client({ name: 'seti-mail-replies', version: '1.0.0' })
  const headers = { authorization: `Bearer ${token}` }
  const transport = new StreamableHTTPClientTransport(login.url, { requestInit: { headers } })
  // The SDK's optional transport fields predate exactOptionalPropertyTypes.
  await client.connect(transport as unknown as Parameters<Client['connect']>[0])
  return {
    thread: async (id) => answerOf(await client.callTool({ name: 'get_thread', arguments: { threadId: id } })),
    close: async () => client.close(),
  }
}
