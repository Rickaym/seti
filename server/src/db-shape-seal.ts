import { ident, type CatalogTable } from './db-catalog.js'
import type { Pool } from './pg.js'
import { eventHash, GENESIS, type ChainRecord } from './store/audit.js'

const SEAL_BATCH = 2000

type EventRow = Omit<ChainRecord, 'prev_hash' | 'hash'>

/** Links every audit event to the one before it and records the head, as appending would. */
export async function sealAuditChain(pool: Pool): Promise<void> {
  const [chained] = await pool<{ n: number }[]>`SELECT count(*) AS n FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'audit_event' AND column_name = 'hash'`
  if ((chained?.n ?? 0) === 0) {
    return
  }
  let prev = GENESIS
  let last = 0
  for (;;) {
    const rows = await pool<EventRow[]>`SELECT id, at, actor, kind, subject_type, subject_id, summary, detail
      FROM audit_event WHERE id > ${last} ORDER BY id LIMIT ${SEAL_BATCH}`
    if (rows.length === 0) {
      break
    }
    const links = rows.map((row) => {
      const hash = eventHash(row, prev)
      const link = { id: row.id, prev, hash }
      prev = hash
      return link
    })
    await pool`UPDATE audit_event AS e SET prev_hash = u.prev, hash = u.hash
      FROM unnest(${links.map((l) => l.id)}::bigint[], ${links.map((l) => l.prev)}::text[],
        ${links.map((l) => l.hash)}::text[]) AS u(id, prev, hash)
      WHERE e.id = u.id`
    last = rows.at(-1)?.id ?? last
  }
  if (last > 0) {
    await pool`INSERT INTO audit_chain (id, anchor_id, anchor_hash, head_id, head_hash)
      VALUES (1, 0, ${GENESIS}, ${last}, ${prev})
      ON CONFLICT (id) DO UPDATE SET anchor_id = 0, anchor_hash = ${GENESIS}, head_id = ${last}, head_hash = ${prev}`
  }
}

/** Moves each identity or serial sequence past the highest value filled, as inserts would. */
export async function resetSequences(pool: Pool, catalog: CatalogTable[]): Promise<void> {
  for (const table of catalog) {
    for (const column of table.columns.filter((c) => c.sequence)) {
      await pool.unsafe(
        `SELECT setval(pg_get_serial_sequence($1, $2), GREATEST(max(${ident(column.name)}), 1)) FROM ${ident(table.name)}`,
        [table.name, column.name],
      )
    }
  }
}
