import { HttpError } from '../http.js'
import type { McpTokens } from '../mcp-oauth.js'
import { GMAIL_HOST } from '../messaging/profiles.js'
import { mcpTokens } from '../sandbox-mcp.js'

/** The host's sign-in to Google's Gmail MCP server; undefined while there is none. */
export const gmailLogin = (tokens: McpTokens = mcpTokens) =>
  tokens.logins().find((login) => login.url.hostname === GMAIL_HOST)

type Tokens = Pick<McpTokens, 'logins' | 'tokenFor'>

function namedLogin(tokens: Tokens, server: string) {
  const matches = tokens
    .logins()
    .filter((login) => login.name === server && login.url.href === `https://${GMAIL_HOST}/mcp/v1`)
  const [login] = matches
  if (login === undefined || matches.length !== 1) {
    throw new HttpError(403, 'Choose a single signed-in Gmail connection')
  }
  return login
}

/** Pin the exact saved account through token refresh and any subsequent reads. */
export async function pinGmailLogin(tokens: Tokens, server: string) {
  const login = namedLogin(tokens, server)
  const token = await tokens.tokenFor(
    login.url,
    (one) => one.key === login.key && one.name === server && one.url.href === login.url.href,
  )
  if (token === null || token === '') {
    throw new HttpError(403, 'Sign in to this Gmail connection again')
  }
  // Refresh may rotate the saved credentials. Pin the resulting login through publication.
  const refreshed = namedLogin(tokens, server)
  if (refreshed.key !== login.key || (refreshed.accessToken !== token && refreshed.accessToken !== login.accessToken)) {
    throw new HttpError(403, 'The Gmail connection changed. Read the message again.')
  }
  const verifyLogin = () => {
    const current = namedLogin(tokens, server)
    if (
      current.key !== refreshed.key ||
      current.accessToken !== refreshed.accessToken ||
      current.refreshToken !== refreshed.refreshToken
    ) {
      throw new HttpError(403, 'The Gmail connection changed. Read the message again.')
    }
  }
  return { login, token, verifyLogin }
}
