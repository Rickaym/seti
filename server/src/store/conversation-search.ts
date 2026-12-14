import { sql, transaction } from '../db.js'
import { errorCode, type Db, type Tx } from '../pg.js'

/** Query words kept; more narrow a search little and slow the phrase check. */
const MAX_TOKENS = 8
/** A last word this short is matched whole, since a prefix of it would match most of the index. */
const PREFIX_MIN = 2
/** A search's time across all its queries, so a long history cannot stall Seti. */
export const SEARCH_BUDGET_MS = 2000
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
  /** Aborts when the caller goes away; every query is cancelled with it. */
  signal: AbortSignal
}

/** A search under way: its transaction, when its time runs out, and what calls it off. */
interface Run {
  tx: Tx
  deadline: number
  signal: AbortSignal
}

/** The search's time ran out between queries. */
class OutOfTime extends Error {}

/** One tier's matches of live agents before the cursor, newest first. */
export interface Tier {
  match: string
  /** Leaves out what the phrase tier holds. */
  without: string | null
  before: number | null
  limit: number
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
export async function queryTokens(q: string, signal?: AbortSignal): Promise<string[]> {
  const rows = await sql<{ lexeme: string }[]>`SELECT u.lexeme FROM unnest(to_tsvector('simple'::regconfig, ${q}))
      AS u, unnest(u.positions) AS pos
    ORDER BY pos LIMIT ${MAX_TOKENS}`.signal(signal)
  return rows.map((row) => row.lexeme)
}

// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never run alone
const words = (query: string) => sql`to_tsvector('simple'::regconfig, s.talk) @@ ${query}::tsquery`

// eslint-disable-next-line @typescript-eslint/promise-function-async -- unrun, so EXPLAIN can wrap it
function tierQuery(db: Db, { match, without, before, limit }: Tier) {
  const apart = without === null ? sql`` : sql`AND NOT ${words(without)}`
  const older = before === null ? sql`` : sql`AND s.message_id < ${before}`
  return db<Omit<ConversationRow, 'exact'>[]>`SELECT s.message_id AS id, s.task_id, s.kind, s.created_at,
      s.talk AS text, t.title, t.color, t.workspace_id
    FROM message_search s JOIN task t ON t.id = s.task_id
    WHERE s.talk IS NOT NULL AND t.archived_at IS NULL AND ${words(match)} ${apart} ${older}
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

/** Caps the next queries at what is left of the search's time, and at `cap` ms when given. */
async function timed(run: Run, cap = Number.POSITIVE_INFINITY, db: Db = run.tx): Promise<void> {
  const left = Math.min(cap, run.deadline - Date.now())
  if (left <= 0) {
    throw new OutOfTime()
  }
  await db`SELECT set_config('statement_timeout', ${String(Math.ceil(left))}, true)`.signal(run.signal)
}

/** Whether the planner expects `match` in so few messages that the word index must be read. */
async function rare(db: Db, match: string, signal?: AbortSignal): Promise<boolean> {
  const [plan] = await db<Estimate[]>`EXPLAIN (FORMAT JSON) SELECT 1 FROM message_search s
    WHERE s.talk IS NOT NULL AND ${words(match)}`.signal(signal)
  const [size] = await db<{ rows: number }[]>`SELECT reltuples::float8 AS rows FROM pg_class
    WHERE oid = 'message_search'::regclass`.signal(signal)
  const expected = plan?.['QUERY PLAN'][0].Plan['Plan Rows'] ?? 0
  const total = size?.rows ?? 0
  return total > 0 && expected < total * COMMON_SHARE
}

/** How long the newest-first walk may look for a page before the word index is read instead. */
const WALK_MS = 300

// eslint-disable-next-line @typescript-eslint/promise-function-async -- a query, run by the caller
const indexScansOff = (db: Db) => db`SELECT set_config('enable_indexscan', 'off', true)`

/** Back to the server's own setting, so the next tier plans with its own choice. */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- a query, run by the caller
const indexScansBack = (db: Db) =>
  db`SELECT set_config('enable_indexscan', reset_val, true) FROM pg_settings WHERE name = 'enable_indexscan'`

/** One tier through the word index: every match is read, then the newest are kept. */
async function fromIndex(run: Run, tier: Tier) {
  await timed(run)
  await indexScansOff(run.tx).signal(run.signal)
  const rows = await tierQuery(run.tx, tier).signal(run.signal)
  await indexScansBack(run.tx).signal(run.signal)
  return rows
}

/**
 * Runs one tier with the scan its words call for: the word index for a rare word, else a walk
 * newest first, which gives way to the index when the planner thought a rare word common.
 */
async function runTier(run: Run, tier: Tier) {
  await timed(run)
  if (await rare(run.tx, tier.match, run.signal)) {
    return fromIndex(run, tier)
  }
  try {
    return await run.tx.savepoint(async (walk) => {
      await timed(run, WALK_MS, walk)
      return tierQuery(walk, tier).signal(run.signal)
    })
  } catch (e) {
    if (errorCode(e) !== QUERY_CANCELED || run.signal.aborted || Date.now() >= run.deadline) {
      throw e
    }
  }
  return fromIndex(run, tier)
}

/** The phrase tier, then all the words in any order, each newest first, one row past `limit`. */
async function pageRows(run: Run, { query, cursor, limit }: ConversationSearch): Promise<ConversationRow[]> {
  const want = limit + 1
  const before = cursor?.before ?? null
  const inPhrase = cursor === null || cursor.exact
  const phrase = inPhrase
    ? await runTier(run, { match: query.phrase ?? query.all, without: null, before, limit: want })
    : []
  const exact = phrase.map((row) => ({ ...row, exact: true }))
  if (exact.length >= want || query.phrase === null) {
    return exact
  }
  const rest = await runTier(run, {
    match: query.all,
    without: query.phrase,
    before: inPhrase ? null : before,
    limit: want - exact.length,
  })
  return [...exact, ...rest.map((row) => ({ ...row, exact: false }))]
}

/**
 * Each row's conversation text as the message holds it, line breaks kept, so snippets redact
 * credentials the way the transcript view does before the text is folded onto one line.
 */
async function withLines(run: Run, rows: ConversationRow[]): Promise<ConversationRow[]> {
  if (rows.length === 0) {
    return rows
  }
  await timed(run)
  const ids = rows.map((row) => row.id)
  const texts = await run.tx<{ id: number; text: string | null }[]>`SELECT m.id, CASE m.kind
      WHEN 'prompt' THEN left(p.j ->> 'text', 8000)
      WHEN 'input' THEN concat_ws(chr(10), p.j ->> 'title', p.j ->> 'subject', left(p.j ->> 'body', 4000))
      WHEN 'sdk' THEN CASE WHEN jsonb_typeof(p.j -> 'message' -> 'content') = 'array' THEN
        (SELECT string_agg(left(b ->> 'text', 8000), chr(10)) FROM jsonb_array_elements(p.j -> 'message' -> 'content')
          AS b WHERE b ->> 'type' = 'text') END
    END AS text
    FROM task_message m CROSS JOIN LATERAL (SELECT m.payload::jsonb AS j) AS p
    WHERE m.id = ANY(${ids}::bigint[])`.signal(run.signal)
  const byId = new Map(texts.map((row) => [row.id, row.text]))
  return rows.map((row) => ({ ...row, text: byId.get(row.id) ?? row.text }))
}

export const conversationSearch = {
  /** The page of matches, or null when the search ran past its time limit. */
  page: async (search: ConversationSearch): Promise<ConversationRow[] | null> => {
    const deadline = Date.now() + SEARCH_BUDGET_MS
    const signal = AbortSignal.any([search.signal, AbortSignal.timeout(SEARCH_BUDGET_MS)])
    try {
      return await sql.begin(async (tx) => {
        const run = { tx, deadline, signal }
        return withLines(run, await pageRows(run, search))
      })
    } catch (e) {
      if (e instanceof OutOfTime || errorCode(e) === QUERY_CANCELED) {
        return null
      }
      throw e
    }
  },
  /** The plan Postgres picks for one tier, with timings when `analyze`, for tests and measures. */
  plan: async (tier: Tier, analyze = false): Promise<string> =>
    transaction(async (tx) => {
      if (await rare(tx, tier.match)) {
        await indexScansOff(tx)
      }
      const explain = analyze ? sql`EXPLAIN (ANALYZE, BUFFERS)` : sql`EXPLAIN`
      const rows = await tx<{ 'QUERY PLAN': string }[]>`${explain} ${tierQuery(tx, tier)}`
      return rows.map((row) => row['QUERY PLAN']).join('\n')
    }),
  /** The agents' names, colours, workspaces and whether each is archived. */
  cards: async (ids: readonly string[], signal?: AbortSignal): Promise<TaskCard[]> =>
    ids.length === 0
      ? []
      : [
          ...(await sql<TaskCard[]>`SELECT id, title, color, workspace_id, archived_at IS NOT NULL AS archived
            FROM task WHERE id = ANY(${[...ids]}::text[])`.signal(signal)),
        ],
}
