import type { MailSendReason } from '@seti/shared'
import { provedService } from '../mcp-identity.js'
import type { McpLogin } from '../mcp-oauth.js'
import { taskDeniedServers } from '../mcp-selection.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { gmailLogin } from '../threads/gmail-client.js'
import type { ReplyArgs } from './args.js'
import { prepareReply } from './deliver.js'
import type { ReplyPlan, ReplyView } from './plan.js'
import { ensureMailThreading } from './readiness.js'
import { readInFull, readInThread } from './reads.js'

/** Why Seti leaves an allowed reply to the connector, which sends it unthreaded as before. */
export type MissReason =
  | 'not_ready'
  | 'not_gmail'
  | 'not_read'
  | 'no_sign_in'
  | 'no_ticket'
  | 'own_recipients'
  | 'new_recipient'
  | 'plan_error'
  | MailSendReason

/** A ticket's plan with the key of the Gmail sign-in it was made with, or why there is none. */
export type Planned = { ok: true; plan: ReplyPlan; login: string } | { ok: false; miss: MissReason }

export const miss = (why: MissReason): Planned => ({ ok: false, miss: why })

const hostZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The messages the agent read in full this turn that the reply may answer, taken at the allow. */
export function readAnswerable(taskId: string, server: string, args: ReplyArgs): ReadonlySet<string> {
  if (args.messageId !== null) {
    return new Set(readInFull(taskId, server, args.messageId) ? [args.messageId] : [])
  }
  return args.threadId === null ? new Set() : readInThread(taskId, server, args.threadId)
}

/** The host's Gmail sign-in while the agent may use it; null without one or when it is off. */
export async function usableLogin(taskId: string): Promise<McpLogin | null> {
  const login = gmailLogin(mcpTokens)
  return login === undefined || (await taskDeniedServers(taskId)).includes(login.name) ? null : login
}

/** Whether the reply goes to anyone the answered message did not name (until the card shows it). */
const reachesNewPeople = (view: ReplyView) =>
  [...view.to, ...view.cc, ...view.bcc].some((recipient) => !recipient.onAnswered)

/** What stops a reply before any read of Gmail, or null when it may be planned. */
async function blocked(server: string, args: ReplyArgs, read: ReadonlySet<string>): Promise<MissReason | null> {
  if (args.to.length > 0 || args.cc.length > 0) {
    return 'own_recipients'
  }
  if (read.size === 0) {
    return 'not_read'
  }
  if ((await ensureMailThreading()).state !== 'ready') {
    return 'not_ready'
  }
  return (await provedService(server)) === 'gmail' ? null : 'not_gmail'
}

/**
 * Plans the allowed reply with the host's Gmail sign-in, answering only a message the agent read
 * in full and going only to people the answered message named (THR-25).
 */
export async function planTicket(taskId: string, server: string, args: ReplyArgs, read: ReadonlySet<string>) {
  const stop = await blocked(server, args, read)
  const login = stop === null ? await usableLogin(taskId) : null
  if (stop !== null || login === null) {
    return miss(stop ?? 'no_sign_in')
  }
  const token = await mcpTokens.tokenFor(login.url, (one) => one.key === login.key)
  if (token === null) {
    return miss('token_refused')
  }
  const canReadSettings = (await ensureMailThreading()).detail?.settings === true
  const prepared = await prepareReply(args, { token, account: login.key, canReadSettings, timeZone: hostZone() })
  if (!prepared.ok) {
    return miss(prepared.reason)
  }
  if (!read.has(prepared.plan.view.answered.id)) {
    return miss('not_read')
  }
  return reachesNewPeople(prepared.plan.view) ? miss('new_recipient') : { ...prepared, login: login.key }
}
