import { MAIL_SEND_REASONS, type NodeAnswer, type NodeAsk } from '@seti/shared'
import { mcpTokens } from '../sandbox-mcp.js'
import { checkUnknownSend, connectorAnswer, sendReply, type Delivery } from './deliver.js'
import { auditMailFailed, auditMailSent, auditMailBlocked, type FailReason, type Sending } from './mail-audit.js'
import { usableLogin, type MissReason, type Planned } from './ticket-plan.js'
import { claimMailTicket } from './tickets.js'

type Answer = NodeAnswer<'mail.deliver'>
type Tool = NodeAsk<'mail.deliver'>['tool']

/** The most threaded replies Seti sends in an hour for one agent. */
const HOURLY = 60
const HOUR_MS = 60 * 60_000

const toolError = (text: string): Answer => ({
  kind: 'answer',
  result: { content: [{ type: 'text', text }], isError: true },
})

const sentAnswer = (sent: { id: string; threadId: string }): Answer => ({
  kind: 'answer',
  result: connectorAnswer(sent),
})

/** When each of an agent's sends of the last hour started, oldest first. */
const attempts = new Map<string, number[]>()

/** Spends one of the agent's sends of the hour; false when none is left. */
function takeHourSlot(taskId: string, now: number): boolean {
  const recent = (attempts.get(taskId) ?? []).filter((at) => now - at <= HOUR_MS)
  if (recent.length >= HOURLY) {
    attempts.set(taskId, recent)
    return false
  }
  attempts.set(taskId, [...recent, now])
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

const OWN_REASONS = {
  seti_error: 'an error in Seti stopped it',
  sign_in_changed: 'the Gmail sign-in changed or was turned off for this agent',
}

function failureText(reason: FailReason): string {
  const why = reason === 'seti_error' || reason === 'sign_in_changed' ? OWN_REASONS[reason] : MAIL_SEND_REASONS[reason]
  return `Seti could not send this reply: ${why}. Nothing was sent.`
}

/** A token of the sign-in the plan was made with, read now; why not when that cannot be. */
async function tokenAtSend(taskId: string, planned: string): Promise<{ token: string } | { failed: FailReason }> {
  const login = await usableLogin(taskId)
  if (login?.key !== planned) {
    return { failed: 'sign_in_changed' }
  }
  const token = await mcpTokens.tokenFor(login.url, (one) => one.key === login.key)
  return token === null ? { failed: 'token_refused' } : { token }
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

/** Sends exactly the plan made when the user allowed the reply, once, with the same sign-in. */
async function send(sending: Sending, login: string): Promise<Answer> {
  const read = await tokenAtSend(sending.taskId, login).catch(() => ({ failed: 'token_refused' as const }))
  if ('failed' in read) {
    return notSent(sending, read.failed)
  }
  const { token } = read
  if (!takeHourSlot(sending.taskId, Date.now())) {
    return notSent(sending, 'hourly_limit')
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

async function blocked(taskId: string, tool: Tool, reason: MissReason): Promise<Answer> {
  await auditMailBlocked(taskId, tool, reason)
  if (reason === 'no_ticket') {
    return toolError('This exact Gmail reply needs approval. Nothing was sent.')
  }
  if (reason === 'detached_reply') {
    return toolError(
      'Nothing was sent. An earlier sent reply is disconnected. Open the original conversation, choose the last valid message from the other party, check recipients and ask for fresh approval. Do not send as new mail.',
    )
  }
  const next =
    reason === 'not_read'
      ? 'Open the original with get_message or get_thread this turn and request fresh approval.'
      : 'Keep the draft and ask the user to review the issue before trying again.'
  return toolError(`Seti blocked this Gmail reply (${reason}). Nothing was sent. ${next} Do not send as a new message.`)
}

/** Both delivery paths require the approved plan. A failed plan never goes to the connector. */
async function deliverPlanned(
  taskId: string,
  tool: Tool,
  planned: Promise<Planned>,
  accountKey?: string,
): Promise<Answer> {
  const ready = await planned
  if (!ready.ok) {
    return blocked(taskId, tool, ready.miss)
  }
  if (accountKey !== undefined && ready.login !== accountKey) {
    return toolError('The Gmail account changed. Nothing was sent.')
  }
  return oneAtATime(taskId, async () => send({ taskId, tool, plan: ready.plan }, ready.login))
}

export async function answerMailDeliver(taskId: string, ask: NodeAsk<'mail.deliver'>): Promise<Answer> {
  const outcome = claimMailTicket(taskId, ask, async (planned) => deliverPlanned(taskId, ask.tool, planned))
  return outcome ?? blocked(taskId, ask.tool, 'no_ticket')
}

export async function answerNativeMail(
  taskId: string,
  ask: NodeAsk<'mail.deliver'>,
  account: { server: string; key: string },
): Promise<Answer> {
  const outcome = claimMailTicket(
    taskId,
    ask,
    async (planned) => deliverPlanned(taskId, ask.tool, planned, account.key),
    account.server,
  )
  return outcome ?? blocked(taskId, ask.tool, 'no_ticket')
}
