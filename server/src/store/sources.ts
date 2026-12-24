import { SOURCE_KINDS, type SourceKind } from '@seti/shared'
import { rowFilter, sql } from '../db.js'
import type { FoundItem } from '../sources/item.js'

/** A ledger row: where the item came from and the transcript row and call whose result holds it. */
export interface SourceItem {
  id: number
  task_id: string
  message_id: number
  call_id: string
  kind: SourceKind
  container: string
  ref: string
  permalink: string
  at: string | null
  spans: string[]
  branches: string[]
}

interface Row {
  id: string
  task_id: string
  message_id: string
  call_id: string
  kind: string
  container: string
  ref: string
  permalink: string
  item_at: string | null
  spans: string
  branches: string[]
}

const kindOf = (kind: string): SourceKind => SOURCE_KINDS.find((known) => known === kind) ?? 'file'

const toItem = (row: Row): SourceItem => ({
  id: Number(row.id),
  task_id: row.task_id,
  message_id: Number(row.message_id),
  call_id: row.call_id,
  kind: kindOf(row.kind),
  container: row.container,
  ref: row.ref,
  permalink: row.permalink,
  at: row.item_at,
  spans: JSON.parse(row.spans) as string[],
  branches: row.branches,
})

/** Most rows one lookup of a key returns, newest first: the same item read again adds a row. */
const PER_REF = 5

/** Escapes `%`, `_` and the escape itself for a LIKE prefix. */
function likePrefix(text: string): string {
  const escaped = text.replace(/[\\%_]/g, (ch) => `\\${ch}`)
  return `${escaped}%`
}

export const sourceItems = {
  add: async (taskId: string, messageId: number, callId: string, items: readonly FoundItem[]): Promise<void> => {
    if (items.length === 0) {
      return
    }
    const rows = items.map((item) => ({
      task_id: taskId,
      message_id: messageId,
      call_id: callId,
      kind: item.kind,
      container: item.container,
      ref: item.ref,
      permalink: item.permalink,
      item_at: item.at,
      spans: JSON.stringify(item.spans),
      branches: [...(item.branches ?? [])],
    }))
    await sql`INSERT INTO source_item ${sql(rows)}`
  },
  /** The agent's items under keys `prefix` starts, read when `branch` of origin was at them. */
  onBranch: async (taskId: string, prefix: string, branch: string): Promise<SourceItem[]> =>
    (
      await sql<Row[]>`SELECT * FROM source_item WHERE task_id = ${taskId} AND ref LIKE ${likePrefix(prefix)}
        AND ${branch} = ANY(branches) ORDER BY id DESC LIMIT ${PER_REF}`
    ).map(toItem),
  /** The agent's items under a key, or under keys it starts, newest first. */
  find: async (taskId: string, ref: string, prefix = false): Promise<SourceItem[]> => {
    const rows = prefix
      ? await sql<Row[]>`SELECT * FROM source_item WHERE task_id = ${taskId} AND ref LIKE ${likePrefix(ref)}
          ORDER BY id DESC LIMIT ${PER_REF}`
      : await sql<Row[]>`SELECT * FROM source_item WHERE task_id = ${taskId} AND ref = ${ref}
          ORDER BY id DESC LIMIT ${PER_REF}`
    return rows.map(toItem)
  },
  /** The newest permalink of one kind in the agent's ledger, which names its workspace. */
  newestPermalink: async (taskId: string, kind: SourceKind): Promise<string | null> => {
    const [row] = await sql<{ permalink: string }[]>`SELECT permalink FROM source_item
      WHERE task_id = ${taskId} AND kind = ${kind} AND permalink <> '' ORDER BY id DESC LIMIT 1`
    return row?.permalink ?? null
  },
  /** The agent's newest items, of one kind when given, each with when the agent read it. */
  recent: async (
    taskId: string,
    kind: SourceKind | null,
    limit: number,
  ): Promise<(SourceItem & { read_at: string })[]> => {
    const rows = await sql<(Row & { read_at: string })[]>`SELECT s.*, m.created_at AS read_at FROM source_item s
      JOIN task_message m ON m.id = s.message_id
      WHERE s.task_id = ${taskId} AND (${kind}::text IS NULL OR s.kind = ${kind})
      ORDER BY s.id DESC LIMIT ${limit}`
    return rows.map((row) => ({ ...toItem(row), read_at: row.read_at }))
  },
  /** Every item of the agent, oldest first. */
  forTask: async (taskId: string): Promise<SourceItem[]> =>
    (await sql<Row[]>`SELECT * FROM source_item WHERE task_id = ${taskId} ORDER BY id`).map(toItem),
  /** Forgets the agent's items before they are read again from its transcript. */
  clear: async (taskId: string): Promise<void> => {
    await sql`DELETE FROM source_item WHERE task_id = ${taskId}`
  },
}

export const transcriptText = {
  /** The ids of the agent's newest rows up to `upTo` whose payload holds `needle`, newest first. */
  holding: async (taskId: string, needle: string, upTo: number, limit: number): Promise<number[]> =>
    (
      await sql<{ id: string }[]>`SELECT id FROM task_message WHERE task_id = ${taskId} AND id <= ${upTo}
        AND strpos(payload, ${needle}) > 0 ORDER BY id DESC LIMIT ${limit}`
    ).map((row) => Number(row.id)),
  /** Whether the agent's transcript holds rows; an archived agent's does not. */
  present: async (taskId: string): Promise<boolean> => {
    const [row] = await sql<{ id: string }[]>`SELECT id FROM task_message WHERE task_id = ${taskId} LIMIT 1`
    return row !== undefined
  },
  /**
   * Whether a row the agent did not write holds one of these texts, compared in lower case: a tool
   * result, a prompt or an update, never its own replies, calls or turn ends.
   */
  mentions: async (taskId: string, needles: readonly string[]): Promise<boolean> => {
    if (needles.length === 0) {
      return false
    }
    const lowered = needles.map((needle) => needle.toLowerCase())
    const read = sql`(kind <> 'sdk' OR ${rowFilter.resultRow} OR NOT (${rowFilter.agentRow} OR ${rowFilter.turnEnd}))`
    const [row] = await sql<{ id: string }[]>`SELECT id FROM task_message WHERE task_id = ${taskId} AND ${read}
      AND EXISTS (SELECT 1 FROM unnest(${lowered}::text[]) AS needle WHERE strpos(lower(payload), needle) > 0)
      LIMIT 1`
    return row !== undefined
  },
}
