import { ACK_OUTCOME_WORDS, ACK_REASON_WORDS, type RequestAck } from '@seti/shared'

/** "Denied while you were away, 3 times", the row's detail in one sentence. */
export function ackSentence(ack: Pick<RequestAck, 'outcome' | 'reason' | 'count'>): string {
  const times = ack.count > 1 ? `, ${String(ack.count)} times` : ''
  return `${ACK_OUTCOME_WORDS[ack.outcome]} ${ACK_REASON_WORDS[ack.reason]}${times}`
}
