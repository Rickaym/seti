import {
  CONVERSATION_PAGE,
  storedAgentColor,
  type ConversationHit,
  type ConversationRole,
  type ConversationSearchResult,
  type EaDocKind,
  type EaSearchHit,
  type RelatedMode,
} from '@seti/shared'
import { conversationSnippet } from './conversation-snippet.js'
import { messages } from './db.js'
import { hiddenIds, transcriptReader } from './direct-privacy.js'
import { searchIndex } from './ea-index.js'
import { errorText } from './error-text.js'
import {
  conversationQuery,
  conversationSearch,
  queryTokens,
  type ConversationCursor,
  type ConversationRow,
  type TaskCard,
} from './store/conversation-search.js'

/** Related hits asked of the EA's index; the merge keeps those not already found. */
const RELATED_ASKED = 20
const RELATED_SHOWN = 8

export interface ConversationSearchInput {
  q: string
  cursor?: string | undefined
  related: boolean
  limit?: number
  /** Only these agents, for an agent below Seti control Full; null for every agent. */
  reach: readonly string[] | null
}

const EMPTY: ConversationSearchResult = { hits: [], next: null, related: [], related_mode: 'off', timed_out: false }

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

/** Drops direct messages the reader is not party to, as find in one agent does. */
async function visible(hits: readonly ConversationHit[]): Promise<ConversationHit[]> {
  if (transcriptReader().kind === 'user' || hits.length === 0) {
    return [...hits]
  }
  const hidden = new Set<number>()
  for (const taskId of new Set(hits.map((hit) => hit.task_id))) {
    const ids = hits.filter((hit) => hit.task_id === taskId).map((hit) => hit.message_id)
    for (const id of await hiddenIds(taskId, await messages.byIds(taskId, ids))) {
      hidden.add(id)
    }
  }
  return hits.filter((hit) => !hidden.has(hit.message_id))
}

interface Related {
  hits: ConversationHit[]
  mode: RelatedMode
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

/** Messages the EA's index finds for the query, never failing the search when it cannot. */
async function related(q: string, tokens: readonly string[], reach: readonly string[] | null): Promise<Related> {
  try {
    const found = await searchIndex({ q, mode: 'hybrid', limit: RELATED_ASKED })
    const inReach = found.hits.filter(
      (hit) => hit.task_id !== null && hit.message_id !== null && (reach === null || reach.includes(hit.task_id)),
    )
    const cards = new Map(
      (await conversationSearch.cards([...new Set(inReach.map((hit) => hit.task_id ?? ''))])).map((card) => [
        card.id,
        card,
      ]),
    )
    const hits = inReach.flatMap((hit) => {
      const card = cards.get(hit.task_id ?? '')
      const made = card === undefined ? null : relatedHit(hit, card, tokens)
      return made === null ? [] : [made]
    })
    return { hits, mode: found.mode === 'hybrid' ? 'semantic' : 'words' }
  } catch (e) {
    process.stderr.write(`conversation search: related hits skipped: ${errorText(e)}\n`)
    return { hits: [], mode: 'off' }
  }
}

/** Related hits that are not exact hits, one per message, best first. */
function merged(exact: readonly ConversationHit[], found: readonly ConversationHit[]): ConversationHit[] {
  const seen = new Set(exact.map((hit) => hit.message_id))
  return found
    .filter((hit) => {
      const fresh = !seen.has(hit.message_id)
      seen.add(hit.message_id)
      return fresh
    })
    .slice(0, RELATED_SHOWN)
}

/**
 * Every live agent's conversation searched in one indexed query: the words as a phrase first,
 * then all of them in any order, newest first within each, paged by cursor. On the first page,
 * when asked, the EA's index adds related messages, which may share no word with the query.
 */
export async function searchConversations(input: ConversationSearchInput): Promise<ConversationSearchResult> {
  const query = conversationQuery(await queryTokens(input.q))
  if (query === null) {
    return EMPTY
  }
  const limit = input.limit ?? CONVERSATION_PAGE
  const cursor = parseCursor(input.cursor)
  const asked = input.related && cursor === null
  const [rows, found] = await Promise.all([
    conversationSearch.page({ query, cursor, limit, reach: input.reach }),
    asked ? related(input.q, query.tokens, input.reach) : Promise.resolve(null),
  ])
  const page = rows ?? []
  const last = page.length > limit ? page[limit - 1] : undefined
  const hits = await visible(page.slice(0, limit).map((row) => hitOf(row, query.tokens)))
  return {
    hits,
    next: last === undefined ? null : cursorOf(last),
    related: found === null ? [] : await visible(merged(hits, found.hits)),
    related_mode: found?.mode ?? 'off',
    timed_out: rows === null,
  }
}
