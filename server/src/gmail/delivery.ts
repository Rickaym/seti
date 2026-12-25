import { MAIL_SEND_REASONS, type NodeAnswer, type NodeAsk } from '@seti/shared'
import { mcpTokens } from '../sandbox-mcp.js'
import { gmailLogin } from '../threads/gmail-client.js'
import { checkUnknownSend, connectorAnswer, sendReply, type Delivery } from './deliver.js'
import { auditMailFailed, auditMailSent, auditMailUnthreaded, type FailReason, type Sending } from './mail-audit.js'
import { claimMailTicket, type Planned } from './tickets.js'

type Answer = NodeAnswer<'mail.deliver'>
type Tool = NodeAsk<'mail.deliver'>['tool']

/** The most threaded replies Seti sends in an hour, over every agent. */
const HOURLY = 60
const HOUR_MS = 60 * 60_000

const PASS: Answer = { kind: 'pass' }

const toolError = (text: string): Answer => ({
  kind: 'answer',
  result: { content: [{ type: 'text', text }], isError: true },
})

const sentAnswer = (sent: { id: string; threadId: string }): Answer => ({
  kind: 'answer',
  result: connectorAnswer(sent),
})

/** When each send of the last hour started, oldest first. */
const attempts: number[] = []

function takeHourSlot(now: number): boolean {
  while (attempts.length > 0 && now - (attempts[0] ?? now) > HOUR_MS) {
    attempts.shift()
  }
  if (attempts.length >= HOURLY) {
    return false
  }
  attempts.push(now)
  return true
}

/** Each agent's last delivery, so its next one starts only after it ends. */
const queues = new Map<string, Promise<unknown>>()

async function oneAtATime<T>(taskId: string, run: () => Promise<T>): Promise<T> {
  const mine = (queues.get(taskId) ?? Promise.resolve()).catch(() => undefined).then(run)
  const tail = mine.catch(() => undefined)
  queues.set(taskId, tail)
  try {
    return await mine
  } finally {
    if (queues.get(taskId) === tail) {
      queues.delete(taskId)
    }
  }
}

async function freshToken(): Promise<string | null> {
  const login = gmailLogin(mcpTokens)
  return login === undefined ? null : mcpTokens.tokenFor(login.url, (one) => one.key === login.key)
}

function failureText(reason: FailReason): string {
  if (reason === 'seti_error') {
    return 'Seti could not send this reply because of an error in Seti. Nothing was sent.'
  }
  return `Seti could not send this reply: ${MAIL_SEND_REASONS[reason]}. Nothing was sent.`
}

const UNCONFIRMED =
  'Seti handed this reply to Gmail but could not confirm that it went out. It may have been sent: ' +
  'check Sent in Gmail before sending it again. Seti does not send it again on its own.'

async function notSent(sending: Sending, reason: FailReason): Promise<Answer> {
  await auditMailFailed(sending, { reason, outcome: 'not_sent' })
  return toolError(failureText(reason))
}

/** An unknown outcome looked up once by its Message-ID; never sent again, whatever it shows. */
async function settleUnknown(sending: Sending, token: string, delivery: Extract<Delivery, { outcome: 'unknown' }>) {
  const check = await checkUnknownSend(token, { messageId: delivery.messageId }).catch(() => ({
    state: 'unreachable' as const,
  }))
  if (check.state === 'sent') {
    await auditMailSent(sending, { id: check.id, threadId: check.threadId, checked: true })
    return sentAnswer(check)
  }
  await auditMailFailed(sending, { reason: delivery.reason, outcome: 'unknown', check: check.state })
  return toolError(UNCONFIRMED)
}

/** Sends exactly the plan made when the user allowed the reply, once. */
async function send(sending: Sending): Promise<Answer> {
  if (!takeHourSlot(Date.now())) {
    return notSent(sending, 'hourly_limit')
  }
  const token = await freshToken().catch(() => null)
  if (token === null) {
    return notSent(sending, 'token_refused')
  }
  let delivery: Delivery
  try {
    delivery = await sendReply(sending.plan, { token })
  } catch {
    return notSent(sending, 'seti_error')
  }
  if (delivery.outcome === 'not_sent') {
    return notSent(sending, delivery.reason)
  }
  if (delivery.outcome === 'unknown') {
    return settleUnknown(sending, token, delivery)
  }
  await auditMailSent(sending, { id: delivery.id, threadId: delivery.threadId, checked: false })
  return sentAnswer(delivery)
}

async function deliverPlanned(taskId: string, tool: Tool, planned: Promise<Planned>): Promise<Answer> {
  const ready = await planned
  if (!ready.ok) {
    await auditMailUnthreaded(taskId, tool, ready.miss)
    return PASS
  }
  return oneAtATime(taskId, async () => send({ taskId, tool, plan: ready.plan }))
}

/**
 * Answers the agent's proxy for a Gmail reply it holds (THR-25): a reply Seti allowed with these
 * exact arguments and could plan goes out through the Gmail API as planned, and the agent gets
 * the connector's answer or a tool error; any other passes to Google as before, audited.
 */
export async function answerMailDeliver(taskId: string, ask: NodeAsk<'mail.deliver'>): Promise<Answer> {
  const outcome = claimMailTicket(taskId, ask, async (planned) => deliverPlanned(taskId, ask.tool, planned))
  if (outcome !== null) {
    return outcome
  }
  await auditMailUnthreaded(taskId, ask.tool, 'no_ticket')
  return PASS
}
