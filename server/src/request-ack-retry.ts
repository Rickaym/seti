import { ACK_OUTCOME_WORDS, type AcknowledgeResult, type RequestAck, type SetiInput } from '@seti/shared'
import { audit } from './audit.js'
import { refuseAgent } from './ea-guard.js'
import { HttpError } from './http.js'
import { deliverInputs, wakeTask } from './inputs.js'
import { auditAcknowledged, relayed } from './request-acks.js'
import { requestAcks } from './store/request-acks.js'

/** What the agent reads when the user lets it ask again. */
function retryInput(ack: Pick<RequestAck, 'id' | 'outcome' | 'what'>): SetiInput {
  return {
    source: 'seti',
    kind: 'back',
    request_id: ack.id,
    subject: ack.what,
    title: 'The user is back',
    body: `You may ask again for: ${ack.what} (${ACK_OUTCOME_WORDS[ack.outcome].toLowerCase()} for the user).`,
    url: null,
  }
}

/**
 * Tells the row's agent that the user is back and it may ask again for what was answered, then
 * acknowledges the row. It allows nothing: the agent asks again and the user answers as usual.
 */
export async function retryAck(id: string): Promise<AcknowledgeResult> {
  refuseAgent('tell an agent to ask again')
  const ack = await requestAcks.get(id)
  if (ack === undefined) {
    throw new HttpError(404, 'This row was already acknowledged')
  }
  if (ack.outcome === 'allowed') {
    throw new HttpError(409, 'Flow allowed this call once; there is nothing to ask again')
  }
  const delivered = await deliverInputs(ack.task_id, [retryInput(ack)])
  if (delivered.outcome === 'skipped') {
    throw new HttpError(409, delivered.reason)
  }
  await wakeTask(ack.task_id)
  await audit.record({
    actor: 'user',
    kind: 'task.retry_told',
    subject_type: 'task',
    subject_id: ack.task_id,
    summary: `Told task "${ack.task_title}" it may ask again${relayed()}: ${ack.what}`,
    detail: { title: ack.task_title, outcome: ack.outcome, reason: ack.reason, what: ack.what },
  })
  const rows = await requestAcks.acknowledge([id])
  await auditAcknowledged(rows, 'user')
  return { acknowledged: rows.length }
}
