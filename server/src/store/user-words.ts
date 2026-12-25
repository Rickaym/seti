import type { MessageRow, PromptPayload, QuestionAnswer, QuestionOption } from '@seti/shared'
import { rowFilter, sql, toMessage, type MessageRecord } from '../db.js'
import { readPayload } from '../stored-rows.js'
import { REWOUND_AWAY } from './own-messages.js'

/**
 * Row `m` is a message the user typed in this Seti: no other author, not automatic, not a
 * retry, not a command, not copied in by an import, not older than its agent, not rewound away.
 */
const TYPED = sql`m.kind = 'prompt'
  AND (m.payload::json ->> 'from') IS NULL
  AND COALESCE(m.payload::json ->> 'auto', 'false') = 'false'
  AND COALESCE(m.payload::json ->> 'retry', 'false') = 'false'
  AND COALESCE(m.payload::json ->> 'imported', 'false') = 'false'
  AND left(COALESCE(m.payload::json ->> 'text', ''), 1) NOT IN ('', '/', '!')
  AND m.created_at >= (SELECT t.created_at FROM task t WHERE t.id = m.task_id)
  AND NOT ${REWOUND_AWAY}`

/** The agent read it: not taken back and not still waiting in its queue. */
const READ = sql`COALESCE(m.payload::json ->> 'queued', 'delivered') = 'delivered'`

/** Not taken back; a message still waiting in the queue counts, as the user wrote it. */
const NOT_TAKEN_BACK = sql`COALESCE(m.payload::json ->> 'queued', '') <> 'removed'`

/** Question `q` was asked inside a span of the conversation a rewind dropped. */
export const QUESTION_REWOUND = sql`EXISTS (SELECT 1 FROM task_rewind r
  JOIN task_message fm ON fm.id = r.prompt_message_id JOIN task_message lm ON lm.id = r.last_message_id
  WHERE r.task_id = q.task_id AND r.restore <> 'code' AND r.state <> 'refused'
    AND q.created_at BETWEEN fm.created_at AND lm.created_at)`

/** Row `q` is the user's answer in Seti to the agent's own question: no secret, not rewound. */
const USERS_ANSWER = sql`q.status = 'answered' AND q.answered_by = 'user' AND q.server IS NULL
  AND q.kind <> 'secret' AND q.answer IS NOT NULL AND q.settled_at IS NOT NULL AND NOT ${QUESTION_REWOUND}`

const ANSWER_SELECT = sql`SELECT q.id, q.header, q.prompt, q.options, q.answer, q.settled_at FROM question q`

/** A session note after which the agent no longer holds what came before. */
const SESSION_BREAK = sql`s.kind = 'seti'
  AND ((s.payload::json ->> 'session') IN ('restarted', 'fresh') OR (s.payload::json ->> 'runtime_was') IS NOT NULL)`

/** A message the user wrote to the agent. */
export interface UserMessageRow {
  id: number
  text: string
  files: string[]
  said_at: string
}

/** An answer the user gave to one of the agent's questions. */
export interface UserAnswerRow {
  id: string
  header: string
  prompt: string
  options: QuestionOption[]
  answer: QuestionAnswer
  said_at: string
}

interface AnswerRecord {
  id: string
  header: string
  prompt: string
  options: string
  answer: string
  settled_at: string
}

function parsed<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

const toAnswer = (row: AnswerRecord): UserAnswerRow => ({
  id: row.id,
  header: row.header,
  prompt: row.prompt,
  options: parsed<QuestionOption[]>(row.options, []),
  answer: parsed<QuestionAnswer>(row.answer, { selected: [], other: null }),
  said_at: row.settled_at,
})

/** The user's typed text without the lines Seti wrote in for each attached file. */
const typedText = (payload: PromptPayload) =>
  (payload.attachments ?? [])
    .reduce((text, file) => text.replaceAll(file.reference, ''), payload.text)
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const toMessageRow = (row: MessageRecord, payload: PromptPayload): UserMessageRow => ({
  id: row.id,
  text: typedText(payload),
  files: (payload.attachments ?? []).map((file) => file.name),
  said_at: row.created_at,
})

function messageRows(rows: readonly MessageRecord[]): UserMessageRow[] {
  return rows.flatMap((row) => {
    const payload = readPayload(row, 'prompt', row.payload)
    return payload === null ? [] : [toMessageRow(row, payload)]
  })
}

export const userWords = {
  /** The user's newest `limit` messages the agent read, none later than `at`, newest first. */
  messages: async (taskId: string, limit: number, at: string): Promise<UserMessageRow[]> =>
    messageRows(
      await sql<MessageRecord[]>`SELECT m.* FROM task_message m
        WHERE m.task_id = ${taskId} AND ${TYPED} AND ${READ} AND m.created_at <= ${at}
        ORDER BY m.id DESC LIMIT ${limit}`,
    ),
  /** The user's newest `limit` answers to the agent's questions, none later than `at`, newest first. */
  answers: async (taskId: string, limit: number, at: string): Promise<UserAnswerRow[]> =>
    (
      await sql<AnswerRecord[]>`${ANSWER_SELECT}
        WHERE q.task_id = ${taskId} AND ${USERS_ANSWER} AND q.settled_at <= ${at}
        ORDER BY q.settled_at DESC LIMIT ${limit}`
    ).map(toAnswer),
  /** How many messages, queued ones too, and answers the user gave the agent after `since`. */
  laterCount: async (taskId: string, since: string): Promise<number> => {
    const [row] = await sql<{ later: number }[]>`SELECT ((
      SELECT count(*) FROM task_message m
      WHERE m.task_id = ${taskId} AND ${TYPED} AND ${NOT_TAKEN_BACK} AND m.created_at > ${since}
    ) + (
      SELECT count(*) FROM question q WHERE q.task_id = ${taskId} AND ${USERS_ANSWER} AND q.settled_at > ${since}
    ))::int AS later`
    return row?.later ?? 0
  },
  /** The user's oldest and newest messages, queued ones too, and answers after `since`. */
  laterEnds: async (taskId: string, since: string) => {
    const said = sql`m.task_id = ${taskId} AND ${TYPED} AND ${NOT_TAKEN_BACK} AND m.created_at > ${since}`
    const answered = sql`q.task_id = ${taskId} AND ${USERS_ANSWER} AND q.settled_at > ${since}`
    const [first, last, firstAnswer, lastAnswer] = await Promise.all([
      sql<MessageRecord[]>`SELECT m.* FROM task_message m WHERE ${said} ORDER BY m.id LIMIT 1`,
      sql<MessageRecord[]>`SELECT m.* FROM task_message m WHERE ${said} ORDER BY m.id DESC LIMIT 1`,
      sql<AnswerRecord[]>`${ANSWER_SELECT} WHERE ${answered} ORDER BY q.settled_at LIMIT 1`,
      sql<AnswerRecord[]>`${ANSWER_SELECT} WHERE ${answered} ORDER BY q.settled_at DESC LIMIT 1`,
    ])
    return { messages: messageRows([...first, ...last]), answers: [...firstAnswer, ...lastAnswer].map(toAnswer) }
  },
  /** Whether question `id` still holds an answer of the user's that no rewind dropped. */
  answerStands: async (taskId: string, id: string): Promise<boolean> =>
    (await sql`SELECT 1 FROM question q WHERE q.task_id = ${taskId} AND q.id = ${id} AND ${USERS_ANSWER}`).length > 0,
  /** How many public group chat posts the user wrote after `since`, and the newest one. */
  userPosts: async (since: string) => {
    const posts = sql`author_kind = 'user' AND to_kind IS NULL AND created_at > ${since}`
    const [counted, newest] = await Promise.all([
      sql<{ n: number }[]>`SELECT count(*)::int AS n FROM team_message WHERE ${posts}`,
      sql<{ text: string; created_at: string }[]>`SELECT text, created_at FROM team_message WHERE ${posts}
        ORDER BY id DESC LIMIT 1`,
    ])
    return { count: counted[0]?.n ?? 0, newest: newest[0] }
  },
  /** Whether message row `id` still counts as the user's: not rewound away since. */
  stands: async (taskId: string, id: number): Promise<boolean> =>
    (await sql`SELECT 1 FROM task_message m WHERE m.task_id = ${taskId} AND m.id = ${id} AND ${TYPED} AND ${READ}`)
      .length > 0,
  /**
   * The agent's own rows that may hold its text, just before row `id` and after the last session
   * break, leaving out what a rewind dropped; newest first.
   */
  agentRowsBefore: async (taskId: string, id: number, limit: number): Promise<MessageRow[]> =>
    (
      await sql<MessageRecord[]>`SELECT m.* FROM task_message m
        WHERE m.task_id = ${taskId} AND m.id < ${id} AND m.kind = 'sdk'
          AND ${rowFilter.agentRow} AND ${rowFilter.ownThread} AND NOT ${REWOUND_AWAY}
          AND m.id > COALESCE((SELECT MAX(s.id) FROM task_message s
            WHERE s.task_id = ${taskId} AND s.id < ${id} AND ${SESSION_BREAK}), 0)
        ORDER BY m.id DESC LIMIT ${limit}`
    ).map(toMessage),
}
