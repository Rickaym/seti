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
    const at = now()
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
  group: async (groupId: string): Promise<Question[]> =>
    list(await sql<QuestionRecord[]>`${SELECT} WHERE q.group_id = ${groupId} ORDER BY q.position`),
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
