import type { MailSendReason } from '@seti/shared'
import { audit } from '../audit.js'
import { tasks } from '../db.js'
import type { ReplyPlan } from './plan.js'
import type { MissReason } from './ticket-plan.js'

/** Why a delivery did not send: Gmail's or the plan's reason, or a fault in Seti itself. */
export type FailReason = MailSendReason | 'seti_error' | 'sign_in_changed'

/** A delivery under way: the agent, the connector tool it called and the plan the user allowed. */
export interface Sending {
  taskId: string
  tool: string
  plan: ReplyPlan
}

const titleOf = async (taskId: string) => (await tasks.get(taskId))?.title ?? taskId

/** What a delivery record says of the reply: counts and flags, never an address, subject or text. */
function shapeOf(plan: ReplyPlan) {
  const { view } = plan
  return {
    recipients: view.to.length + view.cc.length + view.bcc.length,
    attachments: view.attachments.length,
    size: view.size,
    quoted: view.quote.included,
    signature: view.signature,
  }
}

/** Records a threaded reply Gmail took, by its ids alone. */
export async function auditMailSent(
  { taskId, tool, plan }: Sending,
  sent: { id: string; threadId: string; checked: boolean },
): Promise<void> {
  const title = await titleOf(taskId)
  await audit.record({
    actor: 'system',
    kind: 'task.mail_sent',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Sent a threaded Gmail reply the user allowed for task "${title}"`,
    detail: { title, tool, message_id: sent.id, thread_id: sent.threadId, checked: sent.checked, ...shapeOf(plan) },
  })
}

/** Records a threaded reply that did not go, or that Seti cannot say went. */
export async function auditMailFailed(
  { taskId, tool, plan }: Sending,
  failed: { reason: string; outcome: 'not_sent' | 'unknown'; check?: string },
): Promise<void> {
  const title = await titleOf(taskId)
  const what = failed.outcome === 'unknown' ? 'could not confirm' : 'did not send'
  await audit.record({
    actor: 'system',
    kind: 'task.mail_send_failed',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Seti ${what} a threaded Gmail reply for task "${title}": ${failed.reason}`,
    detail: { title, tool, thread_id: plan.message.threadId, ...failed, ...shapeOf(plan) },
  })
}

/** How long one agent's blocked replies for one reason make one record. */
const COALESCE_MS = 10 * 60_000

/** When each agent's last blocked record for each reason was made. */
const lastBlocked = new Map<string, number>()

/** Whether this agent's miss for this reason is the first in its window, noting it if so. */
function firstInWindow(taskId: string, reason: MissReason, now: number): boolean {
  for (const [key, at] of lastBlocked) {
    if (now - at > COALESCE_MS) {
      lastBlocked.delete(key)
    }
  }
  const key = `${taskId}\n${reason}`
  if (lastBlocked.has(key)) {
    return false
  }
  lastBlocked.set(key, now)
  return true
}

/**
 * Records a Gmail reply Seti stopped before sending, with one
 * record per agent and reason every 10 minutes, so an agent cannot grow the log unbounded.
 */
export async function auditMailBlocked(taskId: string, tool: string, reason: MissReason): Promise<void> {
  if (!firstInWindow(taskId, reason, Date.now())) {
    return
  }
  const title = await titleOf(taskId)
  await audit.record({
    actor: 'system',
    kind: 'task.mail_send_failed',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Blocked a Gmail reply for task "${title}" before sending: ${reason}`,
    detail: { title, tool, reason, outcome: 'not_sent' },
  })
}
