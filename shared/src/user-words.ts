import { z } from 'zod'

/** The shortest excerpt Seti matches; one this short must be the user's whole message. */
const CITE_MIN_CHARS = 2
/** From this length an excerpt may be part of the user's message. */
export const CITE_PART_MIN_CHARS = 4
const CITE_MAX_CHARS = 300
/** How old the user's words may be when an agent cites them. */
export const CITE_MAX_AGE_MS = 24 * 60 * 60_000
/** The longest the user's words may be as the recipient reads them; they are never cut. */
export const USER_TEXT_CHARS = 6000
/** How much of the start and of the end of the citing agent's own text a receipt shows. */
const CITED_HEAD_CHARS = 500
const CITED_TAIL_CHARS = 1000
/** What stands where the middle of the citing agent's text was clipped. */
export const CITED_CLIP_MARK = '[... middle clipped by Seti ...]'

/** The excerpt an agent names the user's words by, on a direct message. */
export const userWordsCite = z
  .string()
  .trim()
  .min(CITE_MIN_CHARS)
  .max(CITE_MAX_CHARS)
  .describe(
    "Exact words from one of the user's own messages to you, or from the user's answer to one of your " +
      "questions, in the last 24 hours. Seti shows the other agent the user's whole message word for word, " +
      'its time, your text just before it and what the user wrote to you since, copied from its own records, ' +
      "so it reads the user's words and not yours. Use it when the other agent needs the approval the user " +
      'already gave you. Under 4 characters it must be the whole message. Only with to, never to ea.',
  )

/** One option of a question, as the agent offered it. */
export interface UserWordsOption {
  label: string
  description: string | null
}

/** The question an answer the user gave replied to, as the agent asked it. */
export interface UserWordsQuestion {
  header: string
  prompt: string
  options: UserWordsOption[]
}

/**
 * Seti's copy of words the user wrote to one agent, which it shows another agent beside a direct
 * message from the first. Seti fills every field from its own rows, never from the agent.
 */
export interface UserWordsReceipt {
  /** A message the user typed, or the user's answer to one of the agent's questions. */
  kind: 'message' | 'answer'
  /** The agent the user wrote to, which cited the words, and its handle then. */
  task_id: string
  handle: string
  /** The message row's id, or the question's id. */
  source_id: string
  said_at: string
  /** The user's whole message, or the words the user wrote with an answer. */
  words: string
  /** The options the user picked, for an answer. */
  picked?: string[]
  /** Names of the files the user attached to the message, never their paths. */
  files?: string[]
  /** The citing agent's last text before the message, its middle clipped. */
  before?: string
  question?: UserWordsQuestion
  /** How many messages and answers the user gave the agent after these words, when cited. */
  later: number
}

/** What the citing agent learns of the receipt it attached: that it went, and which words. */
export interface UserWordsAck {
  kind: UserWordsReceipt['kind']
  said_at: string
  characters: number
}

/** The user's part of a receipt as `<user-text>` holds it: the message, or the picks and words. */
export function userTextOf(receipt: Pick<UserWordsReceipt, 'kind' | 'words' | 'picked'>): string {
  if (receipt.kind === 'message') {
    return receipt.words
  }
  const picked = receipt.picked ?? []
  return [
    ...(picked.length === 0 ? [] : [`picked: ${picked.join(' | ')}`]),
    ...(receipt.words === '' ? [] : [`wrote: ${receipt.words}`]),
  ].join('\n')
}

/** The citing agent's text, its middle clipped behind a mark; clipping twice changes nothing. */
export function citedText(text: string): string {
  if (text.length <= CITED_HEAD_CHARS + CITED_TAIL_CHARS + CITED_CLIP_MARK.length + 2) {
    return text
  }
  return `${text.slice(0, CITED_HEAD_CHARS).trimEnd()}\n${CITED_CLIP_MARK}\n${text.slice(-CITED_TAIL_CHARS).trimStart()}`
}
