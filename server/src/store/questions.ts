import type {
  Question,
  QuestionAnswer,
  QuestionAnswerer,
  QuestionKind,
  QuestionOption,
  QuestionSecret,
} from '@seti/shared'
import { now, sql, type Db } from '../db.js'
import { QUESTION_REWOUND } from './user-words.js'

type QuestionRecord = Omit<Question, 'options' | 'answer' | 'secret'> & {
  options: string
  answer: string | null
  secret: string | null
}

/** A question as Seti records it when the agent asks. */
export interface NewQuestion {
  id: string
  group_id: string
  task_id: string
  subagent_id: string | null
  tool_use_id: string
  position: number
  header: string
  prompt: string
  kind: QuestionKind
  multi: boolean
  options: QuestionOption[]
  secret?: QuestionSecret
  server?: string
}

const TASK_LIMIT = 100
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
/** A last group this far ahead means the clock was set back: a new one takes the clock again. */
const CLOCK_BACK_MS = 1000

let lastAsked = 0

/** When a group was asked: its own millisecond, so groups list in the order they were asked. */
function askedAt(): string {
  const at = Date.now()
  lastAsked = lastAsked >= at && lastAsked - at < CLOCK_BACK_MS ? lastAsked + 1 : at
  return new Date(lastAsked).toISOString()
}

/** Question `q` is an agent's ask_question, which no call waits on. */
const ASYNC = sql`starts_with(q.tool_use_id, 'ask_question:') AND q.kind <> 'secret' AND q.server IS NULL`

/** Row `m` is a `seti` update that carries the answers to an ask_question group. */
const ANSWERS_UPDATE = sql`(m.payload::json ->> 'source') = 'seti' AND (m.payload::json ->> 'kind') = 'answered'`

function parsed<T>(text: string | null, fallback: T): T {
  if (text === null) {
    return fallback
  }
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

const toQuestion = (row: QuestionRecord): Question => ({
  ...row,
  options: parsed<QuestionOption[]>(row.options, []),
  answer: parsed<QuestionAnswer | null>(row.answer, null),
  secret: parsed<QuestionSecret | null>(row.secret, null),
})

const list = (rows: readonly QuestionRecord[]) => rows.map(toQuestion)

const SELECT = sql`SELECT q.id, q.group_id, q.task_id, t.title AS task_title, q.subagent_id, q.tool_use_id,
    q.position, q.header, q.prompt, q.kind, q.multi, q.options, q.secret, q.server, q.status, q.answer, q.answered_by,
    q.created_at, q.settled_at
  FROM question q JOIN task t ON t.id = q.task_id`

const RETURNING = sql`RETURNING id, group_id, task_id,
    (SELECT title FROM task WHERE task.id = question.task_id) AS task_title, subagent_id, tool_use_id,
    position, header, prompt, kind, multi, options, secret, server, status, answer, answered_by, created_at, settled_at`

export const questions = {
  /** Records the questions of one tool call, in order. */
  open: async (rows: readonly NewQuestion[]): Promise<Question[]> => {
    const at = askedAt()
    const stored: Question[] = []
    for (const row of rows) {
      const [record] = await sql<QuestionRecord[]>`INSERT INTO question
        (id, group_id, task_id, subagent_id, tool_use_id, position, header, prompt, kind, multi, options,
          secret, server, status, created_at)
        VALUES (${row.id}, ${row.group_id}, ${row.task_id}, ${row.subagent_id}, ${row.tool_use_id},
          ${row.position}, ${row.header}, ${row.prompt}, ${row.kind}, ${row.multi},
          ${JSON.stringify(row.options)}, ${row.secret === undefined ? null : JSON.stringify(row.secret)},
          ${row.server ?? null}, 'open',
          ${at})
        ${RETURNING}`
      if (record === undefined) {
        throw new Error('The question was not recorded')
      }
      stored.push(toQuestion(record))
    }
    return stored
  },
  /** Open questions, of one agent or of all, oldest first. */
  openList: async (taskId?: string): Promise<Question[]> =>
    list(
      taskId === undefined
        ? await sql<QuestionRecord[]>`${SELECT} WHERE q.status = 'open' ORDER BY q.created_at, q.group_id, q.position`
        : await sql<QuestionRecord[]>`${SELECT} WHERE q.status = 'open' AND q.task_id = ${taskId}
            ORDER BY q.created_at, q.group_id, q.position`,
    ),
  /** The agent's open questions asked inside a span of its conversation a rewind dropped. */
  openRewound: async (taskId: string): Promise<Question[]> =>
    list(
      await sql<QuestionRecord[]>`${SELECT} WHERE q.status = 'open' AND q.task_id = ${taskId} AND ${QUESTION_REWOUND}
        ORDER BY q.created_at, q.group_id, q.position`,
    ),
  /** The agent's runtime rows that name `needle`, among its newest `limit`, newest first. */
  rowsNaming: async (taskId: string, needle: string, limit: number): Promise<string[]> =>
    (
      await sql<{ payload: string }[]>`SELECT payload FROM (SELECT id, payload FROM task_message
          WHERE task_id = ${taskId} AND kind = 'sdk' ORDER BY id DESC LIMIT ${limit}) AS recent
        WHERE strpos(payload, ${needle}) > 0 ORDER BY id DESC`
    ).map((row) => row.payload),
  /**
   * ask_question groups settled in the last week with no update carrying their answers, counted
   * only from the first such update on, since groups settled before Seti wrote any were answered
   * into the call that asked.
   */
  settledAsksWithoutUpdate: async (): Promise<{ group_id: string; task_id: string }[]> => {
    const since = new Date(Date.now() - WEEK_MS).toISOString()
    return sql<{ group_id: string; task_id: string }[]>`WITH settled AS (
        SELECT q.group_id, q.task_id, MAX(q.settled_at) AS settled_at FROM question q JOIN task t ON t.id = q.task_id
        WHERE ${ASYNC} AND t.archived_at IS NULL AND q.created_at >= ${since}
        GROUP BY q.group_id, q.task_id HAVING bool_and(q.status IN ('answered', 'dismissed'))
      ), first AS (
        SELECT MIN(m.created_at) AS at FROM task_message m
        WHERE m.task_id IN (SELECT task_id FROM settled) AND m.kind = 'input' AND ${ANSWERS_UPDATE}
      )
      SELECT s.group_id, s.task_id FROM settled s, first f WHERE f.at IS NOT NULL AND s.settled_at >= f.at
        AND NOT EXISTS (SELECT 1 FROM task_message m WHERE m.task_id = s.task_id AND m.kind = 'input'
          AND ${ANSWERS_UPDATE} AND (m.payload::json ->> 'request_id') = s.group_id)`
  },
  /** Locks the rows of a question group for the rest of the transaction. */
  lockGroup: async (groupId: string, db: Db): Promise<void> => {
    await db`SELECT id FROM question WHERE group_id = ${groupId} FOR UPDATE`
  },
  /** Whether the agent of a question runs a turn now, and when its last turn ended. */
  askerOf: async (taskId: string): Promise<{ status: string; turn_ended_at: string | null } | undefined> =>
    (
      await sql<{ status: string; turn_ended_at: string | null }[]>`SELECT status, turn_ended_at FROM task
        WHERE id = ${taskId}`
    ).at(0),
  /** One agent's latest questions in every status, newest first. */
  forTask: async (taskId: string): Promise<Question[]> =>
    list(
      await sql<QuestionRecord[]>`${SELECT} WHERE q.task_id = ${taskId}
        ORDER BY q.created_at DESC, q.position LIMIT ${TASK_LIMIT}`,
    ),
  /** The agent's asks again for a variable it has: open ones, and ones dismissed since then. */
  asksAgain: async (taskId: string, name: string, since: string): Promise<Question[]> =>
    list(
      await sql<QuestionRecord[]>`${SELECT} WHERE q.task_id = ${taskId} AND q.kind = 'secret'
        AND q.secret::jsonb ->> 'name' = ${name} AND q.secret::jsonb ->> 'reason' IS NOT NULL
        AND (q.status = 'open' OR (q.status = 'dismissed' AND q.settled_at >= ${since}))
        ORDER BY q.created_at DESC`,
    ),
  byIds: async (ids: readonly string[]): Promise<Question[]> =>
    list(await sql<QuestionRecord[]>`${SELECT} WHERE q.id = ANY(${[...ids]})`),
  group: async (groupId: string, db: Db = sql): Promise<Question[]> =>
    list(await db<QuestionRecord[]>`${SELECT} WHERE q.group_id = ${groupId} ORDER BY q.position`),
  /** Answers an open question, in `db`'s transaction if given; undefined when it was not open. */
  answer: async (
    id: string,
    answer: QuestionAnswer,
    by: QuestionAnswerer,
    db: Db = sql,
  ): Promise<Question | undefined> =>
    list(
      await db<QuestionRecord[]>`UPDATE question
        SET status = 'answered', answer = ${JSON.stringify(answer)}, answered_by = ${by}, settled_at = ${now()}
        WHERE id = ${id} AND status = 'open' ${RETURNING}`,
    ).at(0),
  /** Marks an open secret question supplied; it keeps no answer, since the value is never stored. */
  supplied: async (id: string): Promise<Question | undefined> =>
    list(
      await sql<QuestionRecord[]>`UPDATE question SET status = 'answered', answered_by = 'user', settled_at = ${now()}
        WHERE id = ${id} AND status = 'open' AND kind = 'secret' ${RETURNING}`,
    ).at(0),
  /** Dismisses an open question, in `db`'s transaction if given; undefined when it was not open. */
  dismiss: async (id: string, by: QuestionAnswerer, db: Db = sql): Promise<Question | undefined> =>
    list(
      await db<QuestionRecord[]>`UPDATE question SET status = 'dismissed', answered_by = ${by}, settled_at = ${now()}
        WHERE id = ${id} AND status = 'open' ${RETURNING}`,
    ).at(0),
  /** Expires the group's open questions, as when the agent stops waiting; returns them. */
  expireGroup: async (groupId: string): Promise<Question[]> =>
    list(
      await sql<QuestionRecord[]>`UPDATE question SET status = 'expired', settled_at = ${now()}
        WHERE group_id = ${groupId} AND status = 'open' ${RETURNING}`,
    ),
  /**
   * Expires every open question that cannot outlive its call, a secret's or an MCP server's, but
   * those of groups a call still waits on; returns them.
   */
  expireCallBound: async (waited: readonly string[]): Promise<Question[]> =>
    list(
      await sql<QuestionRecord[]>`UPDATE question SET status = 'expired', settled_at = ${now()}
        WHERE status = 'open' AND (kind = 'secret' OR server IS NOT NULL)
          AND group_id <> ALL(${waited}::text[]) ${RETURNING}`,
    ),
}
