import { z } from 'zod'
import type { MeaningOff } from './ea-context.js'

/** text: the query anywhere in a message, like a browser's find; words: every word, any order. */
export const SEARCH_MODES = ['text', 'words'] as const
export type SearchMode = (typeof SEARCH_MODES)[number]

export const SEARCH_QUERY_MIN = 2
export const SEARCH_QUERY_MAX = 200
const SEARCH_PAGE = 100
const SEARCH_PAGE_MAX = 200

/** Trims the query and folds each run of whitespace into one space, as the index stores text. */
export const normalizeSearchQuery = (q: string): string => q.normalize('NFC').replace(/\s+/gu, ' ').trim()

export const chatSearchQuery = z.object({
  q: z
    .string()
    .transform(normalizeSearchQuery)
    .pipe(
      z
        .string()
        .min(SEARCH_QUERY_MIN, `Search for at least ${String(SEARCH_QUERY_MIN)} characters`)
        .max(SEARCH_QUERY_MAX)
        .refine((q) => !q.includes('\0'), 'A search cannot hold a null character'),
    ),
  mode: z.enum(SEARCH_MODES).default('text'),
  /** Only matches older than this message id, for the next page. */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(SEARCH_PAGE_MAX).default(SEARCH_PAGE),
  /** An agent's tool calls and output, shell runs and Seti's notes too; by default only messages. */
  tools: z.stringbool().default(false),
})
export type ChatSearchQuery = z.input<typeof chatSearchQuery>

/** A message that matched: where it is, and a short stretch of its text around the match. */
export interface SearchHit {
  id: number
  kind: string
  created_at: string
  snippet: string
}

export interface SearchResult {
  /** Newest first. */
  hits: SearchHit[]
  /** Matches older than the last hit exist; ask again with `before` set to its id. */
  has_more: boolean
  /** Matches from `before` on, counted up to the page size; `has_more` means there are more. */
  total: number
}

/** Hits on one page of a search across every agent's conversation. */
export const CONVERSATION_PAGE = 30
/** Related messages the palette shows, among those its exact hits do not hold. */
export const CONVERSATION_RELATED = 8

/** Where the next page starts: e for the phrase tier, w for the all-words tier, then a message id. */
const conversationCursor = z.string().regex(/^[ew][1-9]\d{0,15}$/u)

export const conversationSearchQuery = z.object({
  q: chatSearchQuery.shape.q,
  cursor: conversationCursor.optional(),
  /** Ask the EA's index for related messages instead, which may share no words; no hits or pages. */
  related: z.stringbool().default(false),
})
export type ConversationSearchQuery = z.input<typeof conversationSearchQuery>

/** user: a prompt; agent: an agent's reply; update: a PR, chat or channel update handed to it. */
export type ConversationRole = 'user' | 'agent' | 'update'

/** One message that matched, with the agent it belongs to and its words found in the snippet. */
export interface ConversationHit {
  task_id: string
  task_title: string
  task_color: string | null
  workspace_id: string
  /** The agent is archived: its message opens with the agent, without a jump. */
  archived: boolean
  message_id: number
  at: string
  role: ConversationRole
  snippet: string
  /** Start and end offsets in `snippet` of each matched word, in order. */
  matches: [number, number][]
}

/** semantic: embeddings took part; words: the index's stemmed words alone; off: no related hits. */
export type RelatedMode = 'semantic' | 'words' | 'off'

export interface ConversationSearchResult {
  /** The phrase first, then every word in any order; newest first within each. */
  hits: ConversationHit[]
  /** The cursor of the next page, or null on the last. */
  next: string | null
  /** With `related` alone: messages the EA's index finds related, best first, one per message. */
  related: ConversationHit[]
  related_mode: RelatedMode
  /** With `related`: why the related hits matched by words, or null. */
  related_off: MeaningOff | null
  /** The search ran out of time before it finished; more words narrow it. */
  timed_out: boolean
}
