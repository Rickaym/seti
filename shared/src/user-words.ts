import { z } from 'zod'

/** The shortest excerpt Seti matches; one this short must be the user's whole message. */
const CITE_MIN_CHARS = 2
/** From this length an excerpt may be part of the user's message. */
export const CITE_PART_MIN_CHARS = 4
const CITE_MAX_CHARS = 300
/** How old the user's words may be when an agent cites them. */
export const CITE_MAX_AGE_MS = 24 * 60 * 60_000
/** The most of the citing agent's own text a receipt shows, clipped from its start. */
export const CITED_TEXT_CHARS = 1500
/** What starts the citing agent's text when its start was clipped. */
export const CITED_CLIP_MARK = '[earlier text clipped] ...'

/** The excerpt an agent names the user's words by, on a direct message. */
export const userWordsCite = z
  .string()
  .trim()
  .min(CITE_MIN_CHARS)
  .max(CITE_MAX_CHARS)
  .describe(
    "Exact words from one of the user's own messages to you, or from the user's answer to one of your " +
      'questions, in the last 24 hours. Seti attaches the whole message, its time and your text just before ' +
      "it, copied from its own records, so the other agent reads the user's words and not yours. Use it when " +
      'the other agent needs the approval the user already gave you. Under 4 characters it must be the whole ' +
      'message. Only with to, never to ea.',
  )

/** The question an answer the user gave replied to, as the agent asked it. */
export interface UserWordsQuestion {
  header: string
  prompt: string
  options: string[]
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
  /** Names of the files the user attached to the message. */
  files?: string[]
  /** The citing agent's last text before the message, clipped from its start. */
  before?: string
  question?: UserWordsQuestion
  /** How many messages and answers the user gave the agent after these words. */
  later: number
}
