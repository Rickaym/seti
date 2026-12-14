import { sql, transaction } from '../db.js'
import { errorCode, type Db, type Tx } from '../pg.js'

/** Query words kept; more narrow a search little and slow the phrase check. */
const MAX_TOKENS = 8
/** A last word this short is matched whole, since a prefix of it would match most of the index. */
const PREFIX_MIN = 2
/** How long each of a search's queries may run, so a long history cannot stall Seti. */
const SEARCH_TIMEOUT_MS = 2000
const QUERY_CANCELED = '57014'

/** The query as the index holds its words: in order, the last one also matching as a prefix. */
export interface ConversationQuery {
  tokens: string[]
  /** Every word, in any order. */
  all: string
  /** The words next to each other in order, or null for one word. */
  phrase: string | null
}

/** Phrase-tier hits come before all-words ones; within a tier, newer messages first. */
export interface ConversationCursor {
  exact: boolean
  before: number
}

export interface ConversationRow {
  id: number
  task_id: string
  kind: string
  created_at: string
  text: string
  title: string
  color: string | null
  workspace_id: string
  /** In the phrase tier. */
  exact: boolean
}

export interface TaskCard {
  id: string
  title: string
  color: string | null
  workspace_id: string
  archived: boolean
}

interface ConversationSearch {
  query: ConversationQuery
  cursor: ConversationCursor | null
  limit: number
  /** Only these agents, for an agent below Seti control Full; null for every live agent. */
  reach: readonly string[] | null
}

/** One tier's matches of live agents before the cursor, newest first. */
export interface Tier {
  match: string
  /** Leaves out what the phrase tier holds. */
  without: string | null
  before: number | null
  limit: number
  reach: readonly string[] | null
}

const literal = (lexeme: string) => `'${lexeme.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`

/** Builds the tsquery texts from the query's words, as Postgres split and lowered them. */
export function conversationQuery(tokens: readonly string[]): ConversationQuery | null {
  const kept = tokens.slice(0, MAX_TOKENS)
  if (kept.length === 0) {
    return null
  }
  const last = kept.length - 1
  const parts = kept.map((token, index) =>
    index === last && token.length >= PREFIX_MIN ? `${literal(token)}:*` : literal(token),
  )
  return { tokens: kept, all: [...new Set(parts)].join(' & '), phrase: kept.length > 1 ? parts.join(' <-> ') : null }
}

/** The query's words as the transcript index splits and lowers them, in the order typed. */
export async function queryTokens(q: string): Promise<string[]> {
  const rows = await sql<{ lexeme: string }[]>`SELECT u.lexeme FROM unnest(to_tsvector('simple'::regconfig, ${q}))
      AS u, unnest(u.positions) AS pos
    ORDER BY pos LIMIT ${MAX_TOKENS}`
  return rows.map((row) => row.lexeme)
}

// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never run alone
const words = (query: string) => sql`to_tsvector('simple'::regconfig, s.talk) @@ ${query}::tsquery`

// eslint-disable-next-line @typescript-eslint/promise-function-async -- unrun, so EXPLAIN can wrap it
function tierQuery(db: Db, { match, without, before, limit, reach }: Tier) {
  const within = reach === null ? sql`` : sql`AND s.task_id = ANY(${[...reach]}::text[])`
  const apart = without === null ? sql`` : sql`AND NOT ${words(without)}`
  const older = before === null ? sql`` : sql`AND s.message_id < ${before}`
  return db<Omit<ConversationRow, 'exact'>[]>`SELECT s.message_id AS id, s.task_id, s.kind, s.created_at,
      s.talk AS text, t.title, t.color, t.workspace_id
    FROM message_search s JOIN task t ON t.id = s.task_id
    WHERE s.talk IS NOT NULL AND t.archived_at IS NULL ${within} AND ${words(match)} ${apart} ${older}
    ORDER BY s.message_id DESC LIMIT ${limit}`
}

interface Estimate {
  'QUERY PLAN': [{ Plan: { 'Plan Rows': number } }]
}

/**
 * Walking messages newest first finds a common word's page at once but reads the whole history
 * for a rare one; below this share of messages the word index is read instead.
 */
const COMMON_SHARE = 0.01

/** Whether the planner expects `match` in so few messages that the word index must be read. */
async function rare(db: Db, match: string): Promise<boolean> {
  const [plan] = await db<Estimate[]>`EXPLAIN (FORMAT JSON) SELECT 1 FROM message_search s
    WHERE s.talk IS NOT NULL AND ${words(match)}`
  const [size] = await db<{ rows: number }[]>`SELECT reltuples::float8 AS rows FROM pg_class
    WHERE oid = 'message_search'::regclass`
  const expected = plan?.['QUERY PLAN'][0].Plan['Plan Rows'] ?? 0
  const total = size?.rows ?? 0
  return total > 0 && expected < total * COMMON_SHARE
}

/** How long the newest-first walk may look for a page before the word index is read instead. */
const WALK_MS = 300

/** One tier through the word index: every match is read, then the newest are kept. */
async function fromIndex(db: Db, tier: Tier) {
  await db`SELECT set_config('enable_indexscan', 'off', true)`
  return tierQuery(db, tier)
}

/**
 * Runs one tier with the scan its words call for: the word index for a rare word, else a walk
 * newest first, which gives way to the index when the planner thought a rare word common.
 */
async function runTier(tx: Tx, tier: Tier) {
  if (await rare(tx, tier.match)) {
    return fromIndex(tx, tier)
  }
  try {
    return await tx.savepoint(async (walk) => {
      await walk`SELECT set_config('statement_timeout', ${String(WALK_MS)}, true)`
      const rows = await tierQuery(walk, tier)
      await walk`SELECT set_config('statement_timeout', ${String(SEARCH_TIMEOUT_MS)}, true)`
      return rows
    })
  } catch (e) {
    if (errorCode(e) !== QUERY_CANCELED) {
      throw e
    }
  }
  return fromIndex(tx, tier)
}

/** The phrase tier, then all the words in any order, each newest first, one row past `limit`. */
async function pageRows(db: Tx, { query, cursor, limit, reach }: ConversationSearch): Promise<ConversationRow[]> {
  const want = limit + 1
  const before = cursor?.before ?? null
  const inPhrase = cursor === null || cursor.exact
  const phrase = inPhrase
    ? await runTier(db, { match: query.phrase ?? query.all, without: null, before, limit: want, reach })
    : []
  const exact = phrase.map((row) => ({ ...row, exact: true }))
  if (exact.length >= want || query.phrase === null) {
    return exact
  }
  const rest = await runTier(db, {
    match: query.all,
    without: query.phrase,
    before: inPhrase ? null : before,
    limit: want - exact.length,
    reach,
  })
  return [...exact, ...rest.map((row) => ({ ...row, exact: false }))]
}

export const conversationSearch = {
  /** The page of matches, or null when the search ran past its time limit. */
  page: async (search: ConversationSearch): Promise<ConversationRow[] | null> => {
    try {
      return await sql.begin(async (tx) => {
        await tx`SELECT set_config('statement_timeout', ${String(SEARCH_TIMEOUT_MS)}, true)`
        return pageRows(tx, search)
      })
    } catch (e) {
      if (errorCode(e) === QUERY_CANCELED) {
        return null
      }
      throw e
    }
  },
  /** The plan Postgres picks for one tier, with timings when `analyze`, for tests and measures. */
  plan: async (tier: Tier, analyze = false): Promise<string> =>
    transaction(async (tx) => {
      if (await rare(tx, tier.match)) {
        await tx`SELECT set_config('enable_indexscan', 'off', true)`
      }
      const explain = analyze ? sql`EXPLAIN (ANALYZE, BUFFERS)` : sql`EXPLAIN`
      const rows = await tx<{ 'QUERY PLAN': string }[]>`${explain} ${tierQuery(tx, tier)}`
      return rows.map((row) => row['QUERY PLAN']).join('\n')
    }),
  /** The agents' names, colours, workspaces and whether each is archived. */
  cards: async (ids: readonly string[]): Promise<TaskCard[]> =>
    ids.length === 0
      ? []
      : [
          ...(await sql<TaskCard[]>`SELECT id, title, color, workspace_id, archived_at IS NOT NULL AS archived
            FROM task WHERE id = ANY(${[...ids]}::text[])`),
        ],
}
