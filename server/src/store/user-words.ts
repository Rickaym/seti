import type { MessageRow, QuestionAnswer, QuestionOption } from '@seti/shared'
import { rowFilter, sql, toMessage, type MessageRecord } from '../db.js'
import { readPayload } from '../stored-rows.js'
import { REWOUND_AWAY } from './own-messages.js'

/**
 * Row `m` is a message the user wrote and the agent read: no other author, not automatic, not a
 * retry, not taken back or still queued, not a command, and not dropped by a rewind.
 */
const USERS_OWN = sql`m.kind = 'prompt'
  AND (m.payload::json ->> 'from') IS NULL
  AND COALESCE(m.payload::json ->> 'auto', 'false') = 'false'
  AND COALESCE(m.payload::json ->> 'retry', 'false') = 'false'
  AND COALESCE(m.payload::json ->> 'queued', 'delivered') = 'delivered'
  AND left(COALESCE(m.payload::json ->> 'text', ''), 1) NOT IN ('', '/', '!')
  AND NOT ${REWOUND_AWAY}`

/** Row `q` is an answer the user gave in Seti to the agent's own question, not a secret. */
const USERS_ANSWER = sql`q.status = 'answered' AND q.answered_by = 'user' AND q.server IS NULL
  AND q.kind <> 'secret' AND q.answer IS NOT NULL AND q.settled_at IS NOT NULL`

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

export const userWords = {
  /** The user's newest `limit` messages to the agent, newest first. */
  messages: async (taskId: string, limit: number): Promise<UserMessageRow[]> => {
    const rows = await sql<MessageRecord[]>`SELECT m.* FROM task_message m
      WHERE m.task_id = ${taskId} AND ${USERS_OWN} ORDER BY m.id DESC LIMIT ${limit}`
    return rows.flatMap((row) => {
      const payload = readPayload(row, 'prompt', row.payload)
      const files = (payload?.attachments ?? []).map((file) => file.name)
      return payload === null ? [] : [{ id: row.id, text: payload.text, files, said_at: row.created_at }]
    })
  },
  /** The user's newest `limit` answers to the agent's questions, newest first. */
  answers: async (taskId: string, limit: number): Promise<UserAnswerRow[]> =>
    (
      await sql<AnswerRecord[]>`SELECT q.id, q.header, q.prompt, q.options, q.answer, q.settled_at FROM question q
        WHERE q.task_id = ${taskId} AND ${USERS_ANSWER} ORDER BY q.settled_at DESC LIMIT ${limit}`
    ).map(toAnswer),
  /** How many messages and answers the user gave the agent after `since`. */
  laterThan: async (taskId: string, since: string): Promise<number> => {
    const [row] = await sql<{ later: number }[]>`SELECT ((
      SELECT count(*) FROM task_message m WHERE m.task_id = ${taskId} AND ${USERS_OWN} AND m.created_at > ${since}
    ) + (
      SELECT count(*) FROM question q WHERE q.task_id = ${taskId} AND ${USERS_ANSWER} AND q.settled_at > ${since}
    ))::int AS later`
    return row?.later ?? 0
  },
  /** The agent's own rows that may hold its text, just before row `id`, newest first. */
  agentRowsBefore: async (taskId: string, id: number, limit: number): Promise<MessageRow[]> =>
    (
      await sql<MessageRecord[]>`SELECT * FROM task_message
        WHERE task_id = ${taskId} AND id < ${id} AND kind = 'sdk' AND ${rowFilter.agentRow} AND ${rowFilter.ownThread}
        ORDER BY id DESC LIMIT ${limit}`
    ).map(toMessage),
}
