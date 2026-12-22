import { randomUUID } from 'node:crypto'
import type { AckOutcome, AckReason, RequestAck, RequestAcks } from '@seti/shared'
import { now, sql } from '../db.js'

/** A request Seti answered for the user, as recorded. */
export interface NewRequestAck {
  task_id: string
  reason: AckReason
  outcome: AckOutcome
  /** The same ask answered again has the same key. */
  ask_key: string
  what: string
}

/** How many rows the list shows; the rest are counted. */
const LISTED = 50

/** How many rows wait at most; past it the oldest are acknowledged by Seti. */
export const ACK_CAP = 500

const COLUMNS = sql`a.id, a.task_id, t.title AS task_title, a.reason, a.outcome, a.what, a.count, a.first_at,
  a.last_at`

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id)

export const requestAcks = {
  /** Records the answer, or counts it on the open row of the same ask; returns the row's id. */
  record: async (ack: NewRequestAck): Promise<string> => {
    const at = now()
    const [row] = await sql<{ id: string }[]>`INSERT INTO request_ack
        (id, task_id, reason, outcome, ask_key, what, first_at, last_at)
      VALUES (${randomUUID()}, ${ack.task_id}, ${ack.reason}, ${ack.outcome}, ${ack.ask_key}, ${ack.what}, ${at}, ${at})
      ON CONFLICT (task_id, ask_key, reason, outcome) WHERE acked_at IS NULL
        DO UPDATE SET count = request_ack.count + 1, last_at = excluded.last_at
      RETURNING id`
    return row?.id ?? ''
  },
  /** The rows that wait, newest first, of every agent or one, and how many more there are. */
  list: async (taskId?: string): Promise<RequestAcks> => {
    const mine = taskId === undefined ? sql`` : sql`AND a.task_id = ${taskId}`
    const acks = await sql<RequestAck[]>`SELECT ${COLUMNS} FROM request_ack a JOIN task t ON t.id = a.task_id
      WHERE a.acked_at IS NULL AND t.archived_at IS NULL ${mine} ORDER BY a.last_at DESC, a.id LIMIT ${LISTED + 1}`
    if (acks.length <= LISTED) {
      return { acks, more: 0 }
    }
    const [count] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM request_ack a JOIN task t
      ON t.id = a.task_id WHERE a.acked_at IS NULL AND t.archived_at IS NULL ${mine}`
    return { acks: acks.slice(0, LISTED), more: (count?.n ?? LISTED) - LISTED }
  },
  get: async (id: string): Promise<RequestAck | undefined> =>
    (
      await sql<RequestAck[]>`SELECT ${COLUMNS} FROM request_ack a JOIN task t ON t.id = a.task_id
        WHERE a.id = ${id} AND a.acked_at IS NULL`
    ).at(0),
  /** Acknowledges the named rows that wait; returns them with their agents and outcomes. */
  acknowledge: async (rowIds: readonly string[]): Promise<{ id: string; task_id: string; outcome: AckOutcome }[]> =>
    sql<{ id: string; task_id: string; outcome: AckOutcome }[]>`UPDATE request_ack SET acked_at = ${now()}
      WHERE id = ANY(${rowIds}::text[]) AND acked_at IS NULL RETURNING id, task_id, outcome`,
  /** Acknowledges every waiting row of one agent, or of every agent. */
  acknowledgeAll: async (taskId?: string): Promise<{ id: string; task_id: string }[]> => {
    const mine = taskId === undefined ? sql`` : sql`AND task_id = ${taskId}`
    return sql<{ id: string; task_id: string }[]>`UPDATE request_ack SET acked_at = ${now()}
      WHERE acked_at IS NULL ${mine} RETURNING id, task_id`
  },
  /** The ids of the oldest waiting rows past the cap. */
  overCap: async (): Promise<string[]> =>
    ids(
      await sql<{ id: string }[]>`SELECT id FROM request_ack WHERE acked_at IS NULL
        ORDER BY last_at DESC, id OFFSET ${ACK_CAP}`,
    ),
}
