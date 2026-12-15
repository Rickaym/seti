import {
  CONVERSATION_PAGE,
  storedAgentColor,
  type ConversationHit,
  type ConversationRole,
  type ConversationSearchResult,
  type EaDocKind,
  type EaSearchHit,
  type MeaningOff,
  type RelatedMode,
} from '@seti/shared'
import { conversationSnippet } from './conversation-snippet.js'
import { searchIndex } from './ea-index.js'
import { errorText } from './error-text.js'
import { credentialFindings } from './scrub.js'
import { inSearchTurn } from './search-gate.js'
import {
  conversationQuery,
  conversationSearch,
  queryTokens,
  type ConversationCursor,
  type ConversationRow,
  type TaskCard,
} from './store/conversation-search.js'

/** Related hits asked of the EA's index; the palette shows those its exact hits do not hold. */
const RELATED_ASKED = 20
/** How long a related lookup may take, the embeddings call included. */
const RELATED_BUDGET_MS = 2000

export interface ConversationSearchInput {
  q: string
  cursor?: string | undefined
  /** Only the EA index's related messages, without the exact hits, which a separate call asks. */
  related: boolean
  limit?: number
  /** Aborts when the caller goes away, which cancels the search's queries. */
  signal?: AbortSignal
}

const EMPTY: ConversationSearchResult = {
  hits: [],
  next: null,
  related: [],
  related_mode: 'off',
  related_off: null,
  timed_out: false,
}

const ROLE_BY_KIND: Readonly<Record<string, ConversationRole>> = { prompt: 'user', input: 'update' }
const ROLE_BY_DOC: Readonly<Record<EaDocKind, ConversationRole>> = {
  prompt: 'user',
  agent: 'agent',
  result: 'agent',
  subagent: 'agent',
  pr_update: 'update',
  pr_body: 'update',
}

const colorOf = (color: string | null) => storedAgentColor.nullable().catch(null).parse(color)

const parseCursor = (cursor: string | undefined): ConversationCursor | null =>
  cursor === undefined ? null : { exact: cursor.startsWith('e'), before: Number(cursor.slice(1)) }

const cursorOf = (row: ConversationRow) => `${row.exact ? 'e' : 'w'}${String(row.id)}`

function hitOf(row: ConversationRow, tokens: readonly string[]): ConversationHit {
  return {
    task_id: row.task_id,
    task_title: row.title,
    task_color: colorOf(row.color),
    workspace_id: row.workspace_id,
    archived: false,
    message_id: row.id,
    at: row.created_at,
    role: ROLE_BY_KIND[row.kind] ?? 'agent',
    ...conversationSnippet(row.text, tokens),
  }
}

interface Related {
  hits: ConversationHit[]
  mode: RelatedMode
  off: MeaningOff | null
}

function relatedHit(hit: EaSearchHit, card: TaskCard, tokens: readonly string[]): ConversationHit | null {
  if (hit.message_id === null) {
    return null
  }
  return {
    task_id: card.id,
    task_title: card.title,
    task_color: colorOf(card.color),
    workspace_id: card.workspace_id,
    archived: card.archived,
    message_id: hit.message_id,
    at: hit.at,
    role: ROLE_BY_DOC[hit.kind],
    ...conversationSnippet(hit.snippet, tokens),
  }
}

/**
 * Messages the EA's index finds for the query, never failing the search when it cannot. A query
 * that holds a credential is never embedded, so it never leaves the machine.
 */
async function related(q: string, tokens: readonly string[], signal: AbortSignal): Promise<Related> {
  try {
    const secret = credentialFindings(q).length > 0
    const mode = secret ? 'text' : 'hybrid'
    const found = await searchIndex({ q, mode, limit: RELATED_ASKED }, Date.now(), signal)
    const inReach = found.hits.filter((hit) => hit.task_id !== null && hit.message_id !== null)
    const ids = [...new Set(inReach.map((hit) => hit.task_id ?? ''))]
    const cards = new Map((await conversationSearch.cards(ids, signal)).map((card) => [card.id, card]))
    const seen = new Set<number>()
    const hits = inReach.flatMap((hit) => {
      const card = cards.get(hit.task_id ?? '')
      const made = card === undefined || seen.has(hit.message_id ?? 0) ? null : relatedHit(hit, card, tokens)
      seen.add(hit.message_id ?? 0)
      return made === null ? [] : [made]
    })
    return {
      hits,
      mode: found.mode === 'hybrid' ? 'semantic' : 'words',
      off: secret ? 'credential' : found.meaning_off,
    }
  } catch (e) {
    if (!signal.aborted) {
      process.stderr.write(`conversation search: related hits skipped: ${errorText(e)}\n`)
    }
    return { hits: [], mode: 'off', off: signal.aborted ? 'unanswered' : null }
  }
}

const KEPT = new AbortController().signal

/**
 * Every live agent's conversation searched in one indexed query: the words as a phrase first,
 * then all of them in any order, newest first within each, paged by cursor. With `related`, the
 * EA's index instead finds related messages, which may share no word with the query. Each runs
 * in its turn of the search gate, under its own time budget.
 */
export async function searchConversations(input: ConversationSearchInput): Promise<ConversationSearchResult> {
  const signal = input.signal ?? KEPT
  return inSearchTurn(signal, async () => {
    const query = conversationQuery(await queryTokens(input.q, signal))
    if (query === null) {
      return EMPTY
    }
    if (input.related) {
      const found = await related(
        input.q,
        query.tokens,
        AbortSignal.any([signal, AbortSignal.timeout(RELATED_BUDGET_MS)]),
      )
      return { ...EMPTY, related: found.hits, related_mode: found.mode, related_off: found.off }
    }
    const limit = input.limit ?? CONVERSATION_PAGE
    const rows = await conversationSearch.page({ query, cursor: parseCursor(input.cursor), limit, signal })
    const page = rows ?? []
    const last = page.length > limit ? page[limit - 1] : undefined
    return {
      ...EMPTY,
      hits: page.slice(0, limit).map((row) => hitOf(row, query.tokens)),
      next: last === undefined ? null : cursorOf(last),
      timed_out: rows === null,
    }
  })
}
