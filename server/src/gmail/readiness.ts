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

/** A check younger than this answers again instead of asking Google twice. */
const FRESH_MS = 10_000

/** The last check's result, in this process only: a restart reads as not checked again. */
let last: MailThreadingDetail | null = null
/** The check under way, which concurrent asks share. */
let running: Promise<void> | null = null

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

async function run(tokens: McpTokens, fetcher: Fetch, actor: 'user' | 'system'): Promise<void> {
  const found = await probe(tokens, fetcher)
  last = { checked_at: now(), ...found }
  const verdict = found.reason === null ? 'ready' : `not ready, ${MAIL_THREADING_REASONS[found.reason]}`
  const who = actor === 'user' ? 'Checked' : 'Seti checked, for an allowed reply,'
  await audit.record({
    actor,
    kind: 'system.mail_readiness_checked',
    subject_type: 'system',
    subject_id: 'gmail',
    summary: `${who} whether the Gmail sign-in can send threaded replies: ${verdict}`,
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
}

const fresh = () => last !== null && Date.now() - Date.parse(last.checked_at) < FRESH_MS

/**
 * Checks, on the user's ask, whether the host's Gmail MCP sign-in can send threaded replies
 * through the Gmail REST API; keeps the result in memory and audits it (THR-18). Asks made
 * while one runs share it, and a result under FRESH_MS old answers without a new check.
 */
export async function checkMailThreading(tokens: McpTokens = mcpTokens, fetcher: Fetch = fetch) {
  refuseDelegates(MAIL_CHECK)
  if (running === null && !fresh()) {
    running = run(tokens, fetcher, 'user').finally(() => {
      running = null
    })
  }
  if (running !== null) {
    await running
  }
  return mailThreading()
}

/** Reasons that may pass on their own, after which Seti's own check may run again. */
const PASSING = new Set<MailThreadingDetail['reason']>(['network', 'google_error'])
/** How long Seti waits before its own check runs again after such a reason. */
const RETRY_MS = 10 * 60_000

/** Whether Seti runs its own check: none ran since the start, or the last met a passing failure. */
const due = () => last === null || (PASSING.has(last.reason) && Date.now() - Date.parse(last.checked_at) >= RETRY_MS)

/**
 * The state for a reply Seti allowed: when no check ran since the server started, or the last
 * one could not reach Google at least 10 minutes ago, Seti runs the same read-only check on its
 * own, audited as its own (THR-18); otherwise the last result, which a definite answer keeps.
 */
export async function ensureMailThreading(tokens: McpTokens = mcpTokens, fetcher: Fetch = fetch) {
  if (running === null && due()) {
    running = run(tokens, fetcher, 'system').finally(() => {
      running = null
    })
  }
  if (running !== null) {
    await running
  }
  return mailThreading()
}
