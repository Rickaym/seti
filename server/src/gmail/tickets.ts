import { isRecord, mcpToolName, type MailSendReason, type NodeAnswer } from '@seti/shared'
import { provedService } from '../mcp-identity.js'
import { taskDeniedServers } from '../mcp-selection.js'
import { callHash } from '../permission-grants.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { gmailLogin } from '../threads/gmail-client.js'
import { replyArgs, type ReplyArgs } from './args.js'
import { prepareReply } from './deliver.js'
import type { ReplyPlan } from './plan.js'
import { mailThreading } from './readiness.js'
import { seenInThread, seenMessage } from './reads.js'

/** How long an allowed reply waits for its request to reach the proxy; it is used once. */
const TICKET_MS = 10 * 60_000

/** Why Seti leaves an allowed reply to the connector, which sends it unthreaded as before. */
export type MissReason =
  'not_ready' | 'not_gmail' | 'not_read' | 'no_sign_in' | 'no_ticket' | 'plan_error' | MailSendReason

/** A ticket's plan, made from the allowed arguments right after the allow, or why there is none. */
export type Planned = { ok: true; plan: ReplyPlan } | { ok: false; miss: MissReason }

type Answer = NodeAnswer<'mail.deliver'>

interface Ticket {
  at: number
  planned: Promise<Planned>
  /** The delivery once the proxy claimed the ticket; a repeat of the request gets the same. */
  outcome: Promise<Answer> | null
}

/** Allowed replies by task, bare tool and the hash of their exact arguments. */
const tickets = new Map<string, Ticket>()

const keyOf = (taskId: string, tool: string, hash: string) => `${taskId}\n${tool}\n${hash}`

function prune(now: number): void {
  for (const [key, ticket] of tickets) {
    if (now - ticket.at > TICKET_MS) {
      tickets.delete(key)
    }
  }
}

const miss = (why: MissReason): Planned => ({ ok: false, miss: why })

/** The messages the agent read this turn that the reply may answer, taken when the user allows. */
function readAnswerable(taskId: string, server: string, args: ReplyArgs): ReadonlySet<string> {
  if (args.messageId !== null) {
    return new Set(seenMessage(taskId, server, args.messageId) === null ? [] : [args.messageId])
  }
  return args.threadId === null ? new Set() : seenInThread(taskId, server, args.threadId)
}

const hostZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Plans the allowed reply with the host's Gmail sign-in, answering only a message the agent read. */
async function planTicket(taskId: string, server: string, args: ReplyArgs, read: ReadonlySet<string>) {
  const threading = mailThreading()
  if (threading.state !== 'ready') {
    return miss('not_ready')
  }
  if (read.size === 0) {
    return miss('not_read')
  }
  if ((await provedService(server)) !== 'gmail') {
    return miss('not_gmail')
  }
  const login = gmailLogin(mcpTokens)
  if (login === undefined || (await taskDeniedServers(taskId)).includes(login.name)) {
    return miss('no_sign_in')
  }
  const token = await mcpTokens.tokenFor(login.url, (one) => one.key === login.key)
  if (token === null) {
    return miss('token_refused')
  }
  const canReadSettings = threading.detail?.settings === true
  const prepared = await prepareReply(args, { token, account: login.key, canReadSettings, timeZone: hostZone() })
  if (!prepared.ok) {
    return miss(prepared.reason)
  }
  return read.has(prepared.plan.view.answered.id) ? prepared : miss('not_read')
}

/**
 * Notes a Gmail reply Seti allowed, by its full MCP tool name and exact arguments, so the agent's
 * proxy hands its request to the control plane instead of Google (THR-25). Planning starts now,
 * from what the agent read this turn; a call that is not a threaded reply gets no ticket.
 */
export function noteMailTicket(taskId: string, name: string, input: unknown): void {
  const tool = mcpToolName(name)
  const server = name.split('__')[1]
  const args = tool !== undefined && isRecord(input) ? replyArgs(tool, input) : null
  if (args === null || server === undefined || !isRecord(input)) {
    return
  }
  const now = Date.now()
  prune(now)
  const key = keyOf(taskId, args.tool, callHash(args.tool, input))
  if (tickets.get(key)?.outcome === null) {
    return
  }
  const read = readAnswerable(taskId, server, args)
  const planned = planTicket(taskId, server, args, read).catch(() => miss('plan_error'))
  tickets.set(key, { at: now, planned, outcome: null })
}

/**
 * Claims the ticket of a reply the proxy holds and starts its delivery once; a repeat of the
 * same request while the ticket lasts gets the first delivery's outcome, never a second send.
 * Null when Seti allowed no such call.
 */
export function claimMailTicket(
  taskId: string,
  call: { tool: string; hash: string },
  deliver: (planned: Promise<Planned>) => Promise<Answer>,
): Promise<Answer> | null {
  prune(Date.now())
  const ticket = tickets.get(keyOf(taskId, call.tool, call.hash))
  if (ticket === undefined) {
    return null
  }
  ticket.outcome ??= deliver(ticket.planned)
  return ticket.outcome
}
