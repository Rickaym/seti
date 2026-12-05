import type { AcknowledgeInput, AcknowledgeResult, RequestAcks } from '@seti/shared'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { fromEa, refuseAgent } from './ea-guard.js'
import { ACK_CAP, requestAcks, type NewRequestAck } from './store/request-acks.js'

const WHAT_CHARS = 300

const clip = (text: string) => (text.length > WHAT_CHARS ? `${text.slice(0, WHAT_CHARS - 3)}...` : text)

const plural = (count: number) => `${String(count)} request${count === 1 ? '' : 's'}`

/** Words for an action the EA relayed on the user's word; none for the user's own. */
export const relayed = () => (fromEa() ? ' through the EA' : '')

/** Counts acknowledged rows by agent and audits each agent's once. */
export async function auditAcknowledged(rows: readonly { task_id: string }[], by: 'user' | 'cap'): Promise<void> {
  const byTask = new Map<string, number>()
  for (const row of rows) {
    byTask.set(row.task_id, (byTask.get(row.task_id) ?? 0) + 1)
  }
  for (const [taskId, count] of byTask) {
    const title = (await tasks.get(taskId))?.title ?? taskId
    const capped = by === 'cap'
    const summary = capped
      ? `Acknowledged the ${plural(count)} of task "${title}" past the cap of ${String(ACK_CAP)} waiting rows`
      : `Acknowledged ${plural(count)} Seti answered for the user of task "${title}"${relayed()}`
    const who = fromEa() ? 'ea' : 'user'
    await audit.record({
      actor: capped ? 'system' : 'user',
      kind: 'task.requests_acknowledged',
      subject_type: 'task',
      subject_id: taskId,
      summary,
      detail: { title, count, by: capped ? 'cap' : who },
    })
  }
}

/**
 * Leaves a row for the user to acknowledge: a request Seti answered in their place. The same ask
 * answered again counts on its open row; past the cap the oldest rows are acknowledged by Seti,
 * each answer staying in the audit log. No push is sent for a row.
 */
export async function recordAck(ack: NewRequestAck): Promise<void> {
  await requestAcks.record({ ...ack, what: clip(ack.what) })
  const over = await requestAcks.overCap()
  if (over.length > 0) {
    await auditAcknowledged(await requestAcks.acknowledge(over), 'cap')
  }
}

export const listAcks = async (taskId?: string): Promise<RequestAcks> => requestAcks.list(taskId)

/**
 * Acknowledges rows: the ones named, one agent's or all. Acknowledging only clears the row; it
 * allows nothing. The user does, or the EA on the user's word; agents never do.
 */
export async function acknowledgeAcks(input: AcknowledgeInput): Promise<AcknowledgeResult> {
  refuseAgent('acknowledge what Seti answered for the user')
  const taskId = 'task_id' in input ? input.task_id : undefined
  const rows = 'ids' in input ? await requestAcks.acknowledge(input.ids) : await requestAcks.acknowledgeAll(taskId)
  await auditAcknowledged(rows, 'user')
  return { acknowledged: rows.length }
}
