import { MAIL_SEND_REASONS } from '@seti/shared'
import { gmailLogin, pinGmailLogin } from '../gmail/grant.js'
import { MailFailure } from '../gmail/message.js'
import { nativeThread } from '../gmail/native-reads.js'
import type { McpTokens } from '../mcp-oauth.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { callGmailTool, GmailReadError } from './gmail-mcp.js'
import type { GmailSession } from './gmail-reader.js'

export { gmailLogin }

/** A native account that disappears or changes must never fall through to a different mailbox. */
async function nativeFor(name: string) {
  const { runtimePins, integrationRegistry } = await import('../integration-registry.js')
  const pins = (await runtimePins()).filter((pin) => pin.provider === 'gmail')
  const [pin] = pins
  if (pin === undefined) {
    return false
  }
  const { drivers } = await integrationRegistry()
  if (
    pins.length !== 1 ||
    pin.name !== name ||
    !drivers.some(
      (driver) =>
        driver.provider === 'gmail' &&
        driver.name === name &&
        driver.revision === pin.revision &&
        driver.native === true,
    )
  ) {
    throw new GmailReadError('The Gmail connection changed. Review the account in Integrations.')
  }
  return true
}

async function nativeSession(tokens: McpTokens, name: string, key: string): Promise<GmailSession> {
  const { token, login, verifyLogin } = await pinGmailLogin(tokens, name)
  if (login.key !== key) {
    throw new GmailReadError('The Gmail sign-in changed. Review the account in Integrations.')
  }
  return {
    thread: async (id) => {
      try {
        verifyLogin()
        const answer = await nativeThread(token, id, fetch)
        verifyLogin()
        return answer
      } catch (e) {
        if (!(e instanceof MailFailure)) {
          throw new GmailReadError('Seti could not read this Gmail thread')
        }
        throw new GmailReadError(
          e.reason === 'too_large' ? 'The Gmail thread is too large' : MAIL_SEND_REASONS[e.reason],
        )
      }
    },
  }
}

/** Reads with the host's sign-in. Only an explicit switch changes how existing follows run. */
export async function openHostGmail(tokens: McpTokens = mcpTokens): Promise<GmailSession | null> {
  const login = gmailLogin(tokens)
  if (login === undefined) {
    return null
  }
  if (await nativeFor(login.name)) {
    return nativeSession(tokens, login.name, login.key)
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
