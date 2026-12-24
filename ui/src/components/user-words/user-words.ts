import { CITE_MAX_AGE_MS, type ReceiptLapse, type UserWordsAck, type UserWordsReceipt } from '@seti/shared'

/** What the user knows of a receipt before Seti answers: its copy, and when it was cited. */
export interface KnownReceipt {
  receipt: UserWordsReceipt
  citedAt: string
  /** Why it no longer counts, as Seti said; undefined when Seti has not said. */
  lapsed?: ReceiptLapse | null | undefined
}

/** Where a receipt stands for the user: whether the recipient read it, and why it lapsed. */
interface ReceiptState {
  read: { at: string; count: number } | null
  lapse: ReceiptLapse | null
}

/** Seti's word on a lapse when it gave one, else only the expiry the cite time shows. */
export function receiptState({ receipt, citedAt, lapsed }: KnownReceipt, now: number): ReceiptState {
  const read = receipt.read_at === undefined ? null : { at: receipt.read_at, count: Math.max(1, receipt.reads ?? 1) }
  if (lapsed !== undefined) {
    return { read, lapse: lapsed }
  }
  return { read, lapse: now - Date.parse(citedAt) > CITE_MAX_AGE_MS ? 'expired' : null }
}

/** Why a receipt no longer counts, in the user's words. */
export function lapseLine(lapse: ReceiptLapse, citer: string): string {
  switch (lapse) {
    case 'expired':
      return 'Expired: cited more than 24 hours ago, so it no longer counts.'
    case 'withdrawn':
      return `No longer stands: the words were taken back or rewound in ${citer}'s conversation.`
    case 'agent_archived':
      return `No longer stands: ${citer} is archived.`
    case 'agent_deleted':
      return `No longer stands: ${citer} is deleted.`
  }
}

/** A direct message the citing agent sent with a receipt, as its post_team_chat result shows it. */
interface CitedPost {
  messageId: number
  to: string | null
  ack: UserWordsAck
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function ackOf(value: unknown): UserWordsAck | null {
  if (!isRecord(value) || typeof value.said_at !== 'string' || typeof value.characters !== 'number') {
    return null
  }
  return value.kind === 'message' || value.kind === 'answer'
    ? { kind: value.kind, said_at: value.said_at, characters: value.characters }
    : null
}

/** The receipt a post_team_chat call attached, read from its result; null for any other result. */
export function citedPost(resultText: string): CitedPost | null {
  if (!resultText.includes('"user_words"')) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(resultText)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.message) || typeof parsed.message.id !== 'number') {
    return null
  }
  const ack = ackOf(parsed.user_words)
  const to = parsed.message.to_handle
  return ack === null ? null : { messageId: parsed.message.id, to: typeof to === 'string' ? `@${to}` : null, ack }
}
