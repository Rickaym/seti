import type { AuditDetail } from '@seti/shared'
import type { Db } from '../pg.js'

const THREE_LEVELS = `
ALTER TABLE task DROP CONSTRAINT task_seti_level_check;
ALTER TABLE task ADD CONSTRAINT task_seti_level_check CHECK (seti_level IN ('off', 'self', 'full'));
`

/** Rewrites one field of the Seti control notes in transcripts from Workers to Self. */
async function notesToSelf(tx: Db, field: 'seti_control' | 'seti_control_was'): Promise<void> {
  await tx`UPDATE task_message SET payload = jsonb_set(payload::jsonb, ${[field]}, '"self"')::text
    WHERE kind = 'seti' AND (payload::json ->> ${field}) = 'workers'`
}

/**
 * Seti control Workers folds into Self, which now starts and manages its own workers: every agent
 * at Workers moves to Self, its transcript's notes with it, audited once when any agent moved.
 */
export async function workersLevelToSelf(tx: Db): Promise<void> {
  const moved = await tx<{ title: string }[]>`UPDATE task SET seti_level = 'self' WHERE seti_level = 'workers'
    RETURNING title`
  await notesToSelf(tx, 'seti_control')
  await notesToSelf(tx, 'seti_control_was')
  await tx.unsafe(THREE_LEVELS)
  if (moved.length === 0) {
    return
  }
  const titles = moved.map((row) => row.title).toSorted((a, b) => a.localeCompare(b))
  const detail: AuditDetail = { agents: titles, seti_control: 'self', previous: 'workers' }
  const summary =
    `Seti control Workers became part of Self: moved ${String(titles.length)} agents to Self, ` +
    'where agents no agent started can start and manage their own workers'
  await tx`INSERT INTO audit_event (at, actor, kind, subject_type, subject_id, summary, detail)
    VALUES (${new Date().toISOString()}, 'system', 'system.seti_levels_migrated', 'system', NULL, ${summary},
      ${JSON.stringify(detail)})`
}
