import { CITE_MAX_AGE_MS, receiptAge, type ReceiptLapse, type TeamMessage, type UserWordsReceipt } from '@seti/shared'
import { audit } from './audit.js'
import { now, tasks } from './db.js'
import { HttpError } from './http.js'
import { attachedTo, laterOf, userPostsSince, VOUCHES, wordsOf } from './receipt-view.js'
import { taskInputs } from './store/inputs.js'
import { teamMembers, teamMessages } from './store/team.js'
import { userWords } from './store/user-words.js'
import { keepsReadsPrivate } from './user-receipts.js'

/** How many times the recipient may read one receipt. */
const READS_MAX = 5

const NOT_YOURS = 'No receipt with that number reached you. Only the agent a direct message went to reads its receipt.'

const STATUS_NOTES = {
  expired: 'This receipt is more than 24 hours old; ask the user again.',
  withdrawn: "These words no longer stand in that agent's conversation, so they do not count; ask the user.",
  agent_archived: 'The agent the user wrote to is archived, so this receipt does not count; ask the user.',
  agent_deleted: 'The agent the user wrote to is deleted, so this receipt does not count; ask the user.',
  read_out: `You have read this receipt ${String(READS_MAX)} times already; ask the user instead.`,
  runtime_unsupported:
    'You run on Gemini, where Seti cannot yet keep this receipt out of other readers of your transcript, ' +
    'so it does not show it; ask the user.',
} as const

/** The receipt on a direct message to the caller; the same refusal for every other reader. */
async function receiptTo(
  callerId: string,
  messageId: number,
): Promise<{ message: TeamMessage; receipt: UserWordsReceipt }> {
  const message = await teamMessages.get(messageId)
  if (message?.to_kind !== 'task' || message.to_task_id !== callerId) {
    throw new HttpError(404, NOT_YOURS)
  }
  const receipt = (await taskInputs.receipts([{ id: messageId, to_task_id: callerId }])).get(messageId)
  if (receipt === undefined) {
    throw new HttpError(404, NOT_YOURS)
  }
  return { message, receipt }
}

/** Every read is counted and audited by ids only; false once the reads are used up. */
async function countRead(callerId: string, messageId: number, receipt: UserWordsReceipt): Promise<boolean> {
  const reads = await taskInputs.countReceiptRead(callerId, messageId, now(), READS_MAX)
  if (reads === null) {
    return false
  }
  const handle = (await teamMembers.get(callerId))?.handle
  const reader = handle === undefined ? 'An agent' : `@${handle}`
  await audit.record({
    actor: 'agent',
    kind: 'team.user_words_read',
    subject_type: 'task',
    subject_id: callerId,
    summary: `${reader} read the user's own words @${receipt.handle} showed it (read ${String(reads)} of ${String(READS_MAX)})`,
    detail: {
      message_id: String(messageId),
      from_task_id: receipt.task_id,
      to_task_id: callerId,
      source_kind: receipt.kind,
      source_id: receipt.source_id,
      read: reads,
    },
  })
  return true
}

/** Why the receipt does not count now, or null when it does. */
export async function receiptLapse(
  receipt: UserWordsReceipt,
  citedAt: string,
  at: number,
): Promise<ReceiptLapse | null> {
  if (at - Date.parse(citedAt) > CITE_MAX_AGE_MS) {
    return 'expired'
  }
  const citing = await tasks.get(receipt.task_id)
  if (citing === undefined) {
    return 'agent_deleted'
  }
  if (citing.archived_at !== null) {
    return 'agent_archived'
  }
  const stands =
    receipt.kind === 'message'
      ? await userWords.stands(receipt.task_id, Number(receipt.source_id))
      : await userWords.answerStands(receipt.task_id, receipt.source_id)
  return stands ? null : 'withdrawn'
}

/**
 * A receipt as its recipient reads it, from Seti's rows at the moment of the call: the user's
 * words unless they no longer count, everything the user wrote to that agent since, and the
 * message it is attached to. `direct` keeps the result hidden from every reader but the
 * recipient and the user wherever the recipient's transcript is read.
 */
export async function readReceipt(callerId: string, messageId: number, at = Date.now()) {
  const { message, receipt } = await receiptTo(callerId, messageId)
  const base = {
    direct: true,
    receipt: messageId,
    attached_to_message: attachedTo(message),
    from_agent: `@${receipt.handle}`,
    kind: receipt.kind,
    said_at: receipt.said_at,
    cited_at: message.created_at,
  }
  const caller = await tasks.get(callerId)
  if (caller === undefined || !keepsReadsPrivate(caller)) {
    return { ...base, status: 'runtime_unsupported', note: STATUS_NOTES.runtime_unsupported }
  }
  if (!(await countRead(callerId, messageId, receipt))) {
    return { ...base, status: 'read_out', note: STATUS_NOTES.read_out }
  }
  const status = await receiptLapse(receipt, message.created_at, at)
  if (status !== null) {
    return { ...base, status, note: STATUS_NOTES[status] }
  }
  return {
    ...base,
    status: 'valid',
    age: receiptAge(receipt.said_at, at),
    ...wordsOf(receipt),
    ...(await laterOf(receipt)),
    ...(await userPostsSince(receipt.said_at)),
    note: VOUCHES,
  }
}
