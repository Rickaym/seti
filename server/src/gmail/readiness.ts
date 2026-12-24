import { MAIL_THREADING_REASONS, type MailThreading, type MailThreadingDetail } from '@seti/shared'
import { audit } from '../audit.js'
import { now } from '../db.js'
import { fromDelegate, refuseDelegates } from '../ea-guard.js'
import type { Fetch, McpTokens } from '../mcp-oauth.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { gmailLogin } from '../threads/gmail-client.js'
import { probeGmailToken, unreached, type GmailProbe } from './rest.js'

/** What only the user does, as refusals name it. */
export const MAIL_CHECK = 'check the Gmail sign-in for threaded replies'

/** The last check's result, in this process only: a restart reads as not checked again. */
let last: MailThreadingDetail | null = null

function stateOf(detail: MailThreadingDetail | null): MailThreading['state'] {
  if (detail === null) {
    return 'not_checked'
  }
  return detail.reason === null ? 'ready' : 'not_ready'
}

/** The last check for the user; the EA, agents and mods get the state word alone (THR-18). */
export function mailThreading(): MailThreading {
  return { state: stateOf(last), detail: fromDelegate() ? null : last }
}

async function probe(tokens: McpTokens, fetcher: Fetch): Promise<GmailProbe> {
  const login = gmailLogin(tokens)
  if (login === undefined) {
    return unreached('no_sign_in')
  }
  const token = await tokens.tokenFor(login.url, (one) => one.key === login.key)
  return token === null ? unreached('token_refused') : probeGmailToken(token, fetcher)
}

/**
 * Checks, on the user's ask, whether the host's Gmail MCP sign-in can send threaded replies
 * through the Gmail REST API; keeps the result in memory and audits it (THR-18).
 */
export async function checkMailThreading(tokens: McpTokens = mcpTokens, fetcher: Fetch = fetch) {
  refuseDelegates(MAIL_CHECK)
  const found = await probe(tokens, fetcher)
  last = { checked_at: now(), ...found }
  const verdict = found.reason === null ? 'ready' : `not ready, ${MAIL_THREADING_REASONS[found.reason]}`
  await audit.record({
    actor: 'user',
    kind: 'system.mail_readiness_checked',
    subject_type: 'system',
    subject_id: 'gmail',
    summary: `Checked whether the Gmail sign-in can send threaded replies: ${verdict}`,
    detail: {
      ready: found.reason === null,
      reason: found.reason,
      scopes: found.scopes,
      send: found.send,
      read: found.read,
      settings: found.settings,
      profile: found.profile,
    },
  })
  return mailThreading()
}
