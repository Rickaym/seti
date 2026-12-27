import { randomUUID } from 'node:crypto'
import type { AuditedCall, AuditedCalls, AuditedCallsQuery, AuditedState, RequestPlain, RequestPr } from '@seti/shared'
import { z } from 'zod'
import { now, sql, transaction, type Db } from '../db.js'
import { readPlain, readPrs } from './permissions.js'

/** A call an Audit rule lets run, as it is saved before it does. */
export interface NewAuditedCall {
  task_id: string
  task_title: string
  tool_name: string
  call_id: string | null
  message_id: number | null
  /** The hash of the whole input, so a call asked about twice while it runs makes one row. */
  input_hash: string
  summary: string
  plain: RequestPlain | null
  prs: readonly RequestPr[]
  branch: string | null
  input: string
  rule: string
  /** The agent whose own rule it is; null for a rule of every agent. */
  rule_task_id: string | null
}

/** What a row says of its call beside the call as it was made. */
export type CallWords = Pick<AuditedCall, 'plain' | 'prs' | 'branch'>

/** A row's new words, with the writes it holds and whether it needs another look. */
export type CallChange = CallWords & { writes?: readonly string[]; unseen: boolean }

type Row = Omit<AuditedCall, 'plain' | 'prs'> & { plain: string | null; prs: string; writes: string }

const writeKeys = z.array(z.string())

const toCall = ({ plain, prs, writes: _writes, ...row }: Row): AuditedCall => ({
  ...row,
  plain: readPlain(plain),
  prs: readPrs(prs),
})

const COLUMNS = sql`c.id, c.task_id, c.task_title, c.tool_name, c.call_id, c.message_id, c.summary, c.plain, c.prs, c.branch, c.writes,
  c.input, c.rule, c.rule_task_id IS NULL AS rule_global, c.state, c.created_at, c.ended_at, c.seen_at,
  (SELECT r.behavior FROM permission_rule r WHERE r.rule = c.rule AND r.behavior <> 'review'
    AND COALESCE(r.task_id, '') = COALESCE(c.rule_task_id, '') LIMIT 1) AS rule_now`

/** The tool name of a write the proxy held, whose record is its own and takes no other write. */
export const WRITE_TOOL = 'GitHub'

export const auditedCalls = {
  get: async (id: string): Promise<AuditedCall | undefined> =>
    (await sql<Row[]>`SELECT ${COLUMNS} FROM audited_call c WHERE c.id = ${id}`).map(toCall).at(0),
  /** Saves the call, or finds the row of the same call while it runs; `added` says which. */
  insert: async (db: Db, call: NewAuditedCall): Promise<{ id: string; added: boolean }> => {
    const [added] = await db<{ id: string }[]>`INSERT INTO audited_call
        (id, task_id, task_title, tool_name, call_id, message_id, input_hash, summary, plain, prs, branch, input,
          rule, rule_task_id, created_at)
      VALUES (${randomUUID()}, ${call.task_id}, ${call.task_title}, ${call.tool_name}, ${call.call_id},
        ${call.message_id}, ${call.input_hash}, ${call.summary}, ${call.plain === null ? null : JSON.stringify(call.plain)},
        ${JSON.stringify(call.prs)}, ${call.branch}, ${call.input}, ${call.rule}, ${call.rule_task_id}, ${now()})
      ON CONFLICT (task_id, call_id, input_hash) WHERE state = 'running' DO NOTHING RETURNING id`
    if (added !== undefined) {
      return { id: added.id, added: true }
    }
    const [running] = await db<{ id: string }[]>`SELECT id FROM audited_call WHERE task_id = ${call.task_id}
      AND call_id = ${call.call_id} AND input_hash = ${call.input_hash} AND state = 'running'`
    if (running === undefined) {
      throw new Error('The call was not saved')
    }
    return { id: running.id, added: false }
  },
  /**
   * Changes what the newest matching row says of its call, a row by its id or the running row of a
   * runtime's own call, one change at a time; false when there is no such row. A change that needs
   * another look puts a row the user had seen back in the list.
   */
  describe: async (
    which: { id: string } | { taskId: string; callId: string },
    change: (call: AuditedCall, writes: readonly string[]) => CallChange,
  ): Promise<boolean> =>
    transaction(async (tx) => {
      const chosen =
        'id' in which
          ? sql`c.id = ${which.id}`
          : sql`c.task_id = ${which.taskId} AND c.call_id = ${which.callId} AND c.state = 'running'
              AND c.tool_name <> ${WRITE_TOOL}`
      const [row] = await tx<Row[]>`SELECT ${COLUMNS} FROM audited_call c WHERE ${chosen}
        ORDER BY c.seq DESC LIMIT 1 FOR UPDATE OF c`
      if (row === undefined) {
        return false
      }
      const held = writeKeys.parse(JSON.parse(row.writes))
      const { plain, prs, branch, writes = held, unseen } = change(toCall(row), held)
      const again = unseen ? tx`, seen_at = NULL` : tx``
      await tx`UPDATE audited_call SET plain = ${plain === null ? null : JSON.stringify(plain)},
        prs = ${JSON.stringify(prs)}, branch = ${branch}, writes = ${JSON.stringify(writes)}
        ${again} WHERE id = ${row.id}`
      return true
    }),
  /** Says which message of the transcript holds a call. */
  place: async (taskId: string, callId: string, messageId: number): Promise<void> => {
    await sql`UPDATE audited_call SET message_id = ${messageId}
      WHERE task_id = ${taskId} AND call_id = ${callId} AND ended_at IS NULL`
  },
  /** Ends the row, unless its end is known already. */
  end: async (id: string, state: AuditedState): Promise<void> => {
    await sql`UPDATE audited_call SET state = ${state}, ended_at = ${now()}
      WHERE id = ${id} AND ended_at IS NULL`
  },
  /** Ends the open rows of a call the runtime says ended; returns them. */
  endCall: async (taskId: string, callId: string, state: AuditedState): Promise<string[]> =>
    (
      await sql<{ id: string }[]>`UPDATE audited_call SET state = ${state}, ended_at = ${now()}
        WHERE task_id = ${taskId} AND call_id = ${callId} AND ended_at IS NULL RETURNING id`
    ).map((row) => row.id),
  /** Marks rows whose end Seti did not see, of one agent or of every agent, except these calls. */
  lose: async (taskId?: string, except: readonly string[] = []): Promise<void> => {
    const mine = taskId === undefined ? sql`` : sql`AND task_id = ${taskId}`
    await sql`UPDATE audited_call SET state = 'unknown' WHERE state = 'running'
      AND NOT (COALESCE(call_id, '') = ANY(${[...except]}::text[])) ${mine}`
  },
  list: async (query: AuditedCallsQuery): Promise<AuditedCalls> => {
    const waiting = query.seen ? sql`` : sql`WHERE c.seen_at IS NULL`
    const rows = await sql<Row[]>`SELECT ${COLUMNS} FROM audited_call c ${waiting}
      ORDER BY c.seq DESC LIMIT ${query.limit + 1}`
    const [count] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audited_call WHERE seen_at IS NULL`
    return {
      calls: rows.slice(0, query.limit).map(toCall),
      unseen: count?.n ?? 0,
      more: rows.length > query.limit,
    }
  },
  /** Marks rows seen: the ones named, or every one up to and including `through`. */
  see: async (db: Db, which: { ids: readonly string[] } | { through: string }): Promise<number> => {
    const chosen =
      'ids' in which
        ? sql`id = ANY(${[...which.ids]}::text[])`
        : sql`seq <= (SELECT seq FROM audited_call WHERE id = ${which.through})`
    return (await db`UPDATE audited_call SET seen_at = ${now()} WHERE seen_at IS NULL AND ${chosen} RETURNING id`)
      .length
  },
}
