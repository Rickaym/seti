import type { DeliveryTiming, TaskInput, UserWordsReceipt } from '@seti/shared'
import { sql, type Db } from '../db.js'
import { readPayload } from '../stored-rows.js'

/** A prompt that reached the agent's queue and was not taken back before the agent read it. */
const SENT = sql`COALESCE(payload::json ->> 'queued', '') <> 'removed'`
const NOT_DISMISSED = sql`(payload::json ->> 'dismissed_at') IS NULL`
/** Not a PR update Seti only recorded, which waits for nobody. */
const NOT_QUIET = sql`(payload::json ->> 'quiet') IS NULL`
/** A pass nobody waited for still goes to the agent with its next turn. */
const READABLE = sql`COALESCE(payload::json ->> 'quiet', 'nothing_pending') = 'nothing_pending'`

/** The id of the last prompt the agent read; updates after it wait for the agent. */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never awaited
const lastRead = (taskId: string) => sql`COALESCE((
  SELECT MAX(id) FROM task_message
  WHERE task_id = ${taskId} AND kind = 'prompt' AND (payload::json ->> 'text') NOT LIKE '/%' AND ${SENT}
), 0)`

/** Waits for the user's next message, as heldForMessage tells it: a channel's or a thread's only. */
const HELD = sql`COALESCE(payload::json ->> 'delivery', '') = 'with_message'`

/** The id of the last prompt that took held updates: one somebody wrote, or a hand-over. */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never awaited
const lastHeldRead = (taskId: string) => sql`COALESCE((
  SELECT MAX(id) FROM task_message
  WHERE task_id = ${taskId} AND kind = 'prompt' AND (payload::json ->> 'text') NOT LIKE '/%' AND ${SENT}
    AND (COALESCE(payload::json ->> 'auto', 'false') = 'false' OR (payload::json ->> 'held') = 'true')
), 0)`

/** A group chat update that carries one team message. */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never awaited
const TEAM_MESSAGE = (messageId: number) =>
  sql`(payload::json ->> 'source') = 'team' AND (payload::json ->> 'message_id') = ${String(messageId)}`

/** Which updates a read looks at: those a next turn takes, those held for the user's, or both. */
type UnreadScope = 'unheld' | 'held' | 'all'

/**
 * The undismissed updates after the prompt that read their kind; a held one outlasts automatic
 * turns. The bound that holds for every row of the scope lets an index skip what was read before.
 */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never awaited
export const unread = (taskId: string, scope: UnreadScope) => {
  const own = sql`task_id = ${taskId} AND kind = 'input' AND ${NOT_DISMISSED}`
  switch (scope) {
    case 'unheld':
      return sql`${own} AND id > ${lastRead(taskId)} AND NOT ${HELD}`
    case 'held':
      return sql`${own} AND id > ${lastHeldRead(taskId)} AND ${HELD}`
    case 'all':
      return sql`${own} AND id > ${lastHeldRead(taskId)} AND (${HELD} OR id > ${lastRead(taskId)})`
  }
}

/** An unread update that waits for the agent, which a quiet one never does. */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never awaited
const waiting = (taskId: string, scope: UnreadScope) => sql`${unread(taskId, scope)} AND ${NOT_QUIET}`

/** The newest `limit` unread updates: those that wait, or all the agent reads with a turn. */
async function newest(
  taskId: string,
  limit: number,
  scope: { held: boolean; readable: boolean },
): Promise<TaskInput[]> {
  const rows = await sql<{ id: number; payload: string }[]>`SELECT id, payload FROM (
      SELECT id, payload FROM task_message
      WHERE ${unread(taskId, scope.held ? 'all' : 'unheld')} AND ${scope.readable ? READABLE : NOT_QUIET}
      ORDER BY id DESC LIMIT ${limit}
    ) AS pending ORDER BY id`
  return rows.flatMap((row) => readPayload({ task_id: taskId, id: row.id }, 'input', row.payload) ?? [])
}

/** A direct message to an agent, by id and recipient. */
interface SentDirect {
  id: number
  to_task_id: string
}

/** The receipts Seti attached to direct messages, read from each recipient's own update. */
async function receipts(sent: readonly SentDirect[]): Promise<Map<number, UserWordsReceipt>> {
  if (sent.length === 0) {
    return new Map()
  }
  const recipients = new Map(sent.map((message) => [message.id, message.to_task_id]))
  const rows = await sql<{ id: number; task_id: string; payload: string }[]>`SELECT id, task_id, payload
    FROM task_message WHERE kind = 'input' AND task_id IN ${sql([...new Set(recipients.values())])}
      AND (payload::json ->> 'source') = 'team' AND (payload::json -> 'receipt') IS NOT NULL
      AND (payload::json ->> 'message_id') IN ${sql([...recipients.keys()].map(String))}`
  const found = new Map<number, UserWordsReceipt>()
  for (const row of rows) {
    const input = readPayload(row, 'input', row.payload)
    if (input?.source === 'team' && input.receipt !== undefined && recipients.get(input.message_id) === row.task_id) {
      found.set(input.message_id, input.receipt)
    }
  }
  return found
}

/** A `seti` update that carries the answers to one of the agent's ask_question groups. */
const ANSWERS = sql`(payload::json ->> 'source') = 'seti' AND (payload::json ->> 'kind') = 'answered'`

export const taskInputs = {
  receipts,
  /** Whether an update already carries the answers to question group `groupId`. */
  answerNoted: async (taskId: string, groupId: string, db: Db = sql): Promise<boolean> =>
    (
      await db`SELECT 1 FROM task_message WHERE task_id = ${taskId} AND kind = 'input' AND ${ANSWERS}
        AND (payload::json ->> 'request_id') = ${groupId} LIMIT 1`
    ).length > 0,
  /** Whether answers to the agent's questions wait for it, unread. */
  answersWaiting: async (taskId: string): Promise<boolean> =>
    (await sql`SELECT 1 FROM task_message WHERE ${waiting(taskId, 'unheld')} AND ${ANSWERS} LIMIT 1`).length > 0,
  /** The question groups whose answers wait for the agent, unread. */
  unreadAnswerGroups: async (taskId: string): Promise<string[]> =>
    (
      await sql<{ group_id: string }[]>`SELECT DISTINCT payload::json ->> 'request_id' AS group_id
        FROM task_message WHERE ${waiting(taskId, 'unheld')} AND ${ANSWERS}`
    ).map((row) => row.group_id),
  /**
   * The question groups asked before the part of the conversation rewind `rewindId` takes back,
   * whose answers the agent read inside that part.
   */
  answersReadInRewind: async (taskId: string, rewindId: number): Promise<string[]> =>
    (
      await sql<{ group_id: string }[]>`SELECT DISTINCT u.payload::json ->> 'request_id' AS group_id
        FROM task_message u JOIN task_rewind r ON r.id = ${rewindId} AND r.task_id = u.task_id
          JOIN task_message fm ON fm.id = r.prompt_message_id
        WHERE u.task_id = ${taskId} AND u.kind = 'input'
          AND (u.payload::json ->> 'source') = 'seti' AND (u.payload::json ->> 'kind') = 'answered'
          AND (SELECT MIN(p.id) FROM task_message p WHERE p.task_id = u.task_id AND p.kind = 'prompt' AND p.id > u.id
            AND (p.payload::json ->> 'text') NOT LIKE '/%'
            AND COALESCE(p.payload::json ->> 'queued', '') <> 'removed') BETWEEN r.prompt_message_id AND r.last_message_id
          AND EXISTS (SELECT 1 FROM question q WHERE q.group_id = u.payload::json ->> 'request_id'
            AND q.created_at < fm.created_at)`
    ).map((row) => row.group_id),
  /**
   * Takes back the agent's last prompt when it handed over updates and the runtime wrote nothing
   * after it, as when its session failed before reading it, so those updates wait again; returns
   * the prompt's id, or null.
   */
  takeBackUnreadHandOver: async (taskId: string): Promise<number | null> =>
    (
      await sql<{ id: number }[]>`UPDATE task_message
        SET payload = (payload::jsonb || jsonb_build_object('queued', 'removed'))::text
        WHERE id = (SELECT MAX(id) FROM task_message WHERE task_id = ${taskId} AND kind = 'prompt')
          AND task_id = ${taskId} AND (payload::json ->> 'auto') = 'true' AND ${SENT}
          AND NOT EXISTS (SELECT 1 FROM task_message s WHERE s.task_id = ${taskId} AND s.kind = 'sdk'
            AND s.id > task_message.id)
        RETURNING id`
    ).at(0)?.id ?? null,
  /** Counts one more read of the receipt on team message `messageId`; null once `limit` were made. */
  countReceiptRead: async (taskId: string, messageId: number, at: string, limit: number): Promise<number | null> => {
    const reads = sql`COALESCE((payload::jsonb #>> '{receipt,reads}')::int, 0)`
    const [row] = await sql<{ reads: number }[]>`UPDATE task_message
      SET payload = jsonb_set(
        jsonb_set(payload::jsonb, '{receipt,reads}', to_jsonb(${reads} + 1)),
        '{receipt,read_at}', COALESCE(payload::jsonb #> '{receipt,read_at}', to_jsonb(${at}::text)))::text
      WHERE task_id = ${taskId} AND kind = 'input' AND ${TEAM_MESSAGE(messageId)}
        AND (payload::json -> 'receipt') IS NOT NULL AND ${reads} < ${limit}
      RETURNING (payload::jsonb #>> '{receipt,reads}')::int AS reads`
    return row?.reads ?? null
  },
  /** The newest `limit` waiting updates; without `held`, only those an automatic turn takes. */
  pending: async (taskId: string, limit: number, held = true): Promise<TaskInput[]> =>
    newest(taskId, limit, { held, readable: false }),
  /** What the agent reads with a turn: the waiting updates and the quiet ones that go along. */
  forTurn: async (taskId: string, limit: number, held = true): Promise<TaskInput[]> =>
    newest(taskId, limit, { held, readable: true }),
  /**
   * How soon the waiting updates of these sources want a turn: now when any asks to join a
   * running turn, else after_turn; null when none may start a turn, as held ones never do.
   */
  waking: async (
    taskId: string,
    sources: readonly TaskInput['source'][],
  ): Promise<Exclude<DeliveryTiming, 'with_message'> | null> => {
    const [row] = await sql<
      { now: boolean | null }[]
    >`SELECT bool_or(COALESCE(payload::json ->> 'delivery', '') = 'now') AS now
      FROM task_message
      WHERE ${waiting(taskId, 'unheld')} AND (payload::json ->> 'source') IN ${sql(sources)}`
    if (row === undefined || row.now === null) {
      return null
    }
    return row.now ? 'now' : 'after_turn'
  },
  /** Whether an update waits for the user's next message. */
  held: async (taskId: string): Promise<boolean> =>
    (await sql`SELECT 1 FROM task_message WHERE ${waiting(taskId, 'held')} LIMIT 1`).length > 0,
  /**
   * Marks the waiting updates up to `upTo` dismissed, except answers to the agent's questions,
   * which always reach it; returns their ids, oldest first.
   */
  dismiss: async (taskId: string, upTo: number, at: string): Promise<number[]> =>
    (
      await sql<{ id: number }[]>`UPDATE task_message
        SET payload = (payload::jsonb || jsonb_build_object('dismissed_at', ${at}::text))::text
        WHERE ${waiting(taskId, 'all')} AND id <= ${upTo} AND NOT (${ANSWERS})
        RETURNING id`
    )
      .map((row) => row.id)
      .sort((a, b) => a - b),
  /** Marks dismissed the waiting update that carries team message `messageId`; returns its ids. */
  dismissTeamMessage: async (taskId: string, messageId: number, at: string): Promise<number[]> =>
    (
      await sql<{ id: number }[]>`UPDATE task_message
        SET payload = (payload::jsonb || jsonb_build_object('dismissed_at', ${at}::text))::text
        WHERE ${waiting(taskId, 'unheld')} AND ${TEAM_MESSAGE(messageId)}
        RETURNING id`
    ).map((row) => row.id),
  /** Whether an update of the task carries team message `messageId`, read or not. */
  hasTeamMessage: async (taskId: string, messageId: number): Promise<boolean> =>
    (
      await sql`SELECT 1 FROM task_message
        WHERE task_id = ${taskId} AND kind = 'input' AND ${TEAM_MESSAGE(messageId)} LIMIT 1`
    ).length > 0,
  /** The team messages among `messageIds` whose updates still wait for the agent. */
  waitingTeamMessages: async (taskId: string, messageIds: readonly number[]): Promise<Set<number>> =>
    new Set(
      (
        await sql<{ message_id: string }[]>`SELECT payload::json ->> 'message_id' AS message_id FROM task_message
          WHERE ${waiting(taskId, 'unheld')} AND (payload::json ->> 'source') = 'team'
            AND (payload::json ->> 'message_id') IN ${sql(messageIds.map(String))}`
      ).map((row) => Number(row.message_id)),
    ),
  /** Start times of the newest automatic turns since `since` and since the user last wrote. */
  autoTurnsSince: async (taskId: string, since: string, limit: number): Promise<string[]> =>
    (
      await sql<{ created_at: string }[]>`SELECT created_at FROM task_message
        WHERE task_id = ${taskId} AND kind = 'prompt' AND (payload::json ->> 'auto') = 'true' AND ${SENT}
          AND created_at >= ${since}
          AND id > COALESCE((
            SELECT MAX(id) FROM task_message
            WHERE task_id = ${taskId} AND kind = 'prompt' AND COALESCE(payload::json ->> 'auto', 'false') = 'false'
              AND ${SENT}
          ), 0)
        ORDER BY id DESC LIMIT ${limit}`
    ).map((row) => row.created_at),
}
