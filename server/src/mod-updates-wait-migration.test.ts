import { describe, expect, it } from 'vitest'
import { now, sql, transaction } from './db.js'
import { auditEvents } from './store/audit.js'
import { updatesNowWaiting } from './store/schema-mods-runtime.js'
import { MIGRATIONS } from './store/schema.js'

const OLD_SHAPE = `
ALTER TABLE mod_install ADD COLUMN update_delay_hours INTEGER NOT NULL DEFAULT 24
  CHECK (update_delay_hours BETWEEN 0 AND 168);
ALTER TABLE mod_install DROP CONSTRAINT mod_install_pending_reason_check;
ALTER TABLE mod_install ADD CONSTRAINT mod_install_pending_reason_check
  CHECK (pending_reason IN ('consent', 'delay'));
`

const HASH_DIGIT = { consent: 'c', delay: 'd', none: 'e' } as const

async function seed(modId: string, reason: 'consent' | 'delay' | null): Promise<string> {
  const at = now()
  const hash = HASH_DIGIT[reason ?? 'none'].repeat(64)
  await sql`INSERT INTO mod_version (mod_id, hash, version, manifest, files, size, fetched_at)
    VALUES (${modId}, ${hash}, '1.1.0', ${sql.json({ id: modId, name: 'Linear' })}, ${Buffer.from('{}')}, 2, ${at})`
  await sql`INSERT INTO mod_install (mod_id, source_kind, source, current_hash, pending_hash, pending_reason,
      pending_since, update_delay_hours, installed_at, updated_at)
    VALUES (${modId}, 'git', 'https://git.example.com/m.git', ${'a'.repeat(64)},
      ${reason === null ? null : hash}, ${reason}, ${reason === null ? null : at}, 2, ${at}, ${at})`
  return hash
}

async function migrate(): Promise<void> {
  const migration = MIGRATIONS.find((entry) => entry.name === 'mod_updates_wait')
  await transaction(async (tx) => {
    await tx.unsafe(migration?.sql ?? '')
    await migration?.run?.(tx)
  })
}

describe('mod_updates_wait migration', () => {
  it('turns a version staged for its delay into one that waits for consent, says so once, and drops the delay', async () => {
    await sql.unsafe(OLD_SHAPE)
    const delayed = await seed('linear', 'delay')
    await seed('asked', 'consent')
    await seed('idle', null)
    await migrate()

    const rows = await sql<{ mod_id: string; pending_reason: string | null }[]>`
      SELECT mod_id, pending_reason FROM mod_install ORDER BY mod_id`
    expect(rows).toEqual([
      { mod_id: 'asked', pending_reason: 'consent' },
      { mod_id: 'idle', pending_reason: null },
      { mod_id: 'linear', pending_reason: 'consent' },
    ])
    await expect(sql`UPDATE mod_install SET pending_reason = 'delay' WHERE mod_id = 'linear'`).rejects.toThrow(
      /check constraint/,
    )
    const column = await sql`SELECT 1 FROM information_schema.columns
      WHERE table_name = 'mod_install' AND column_name = 'update_delay_hours'`
    expect(column).toHaveLength(0)

    expect(updatesNowWaiting.splice(0)).toEqual([{ modId: 'linear', name: 'Linear', version: '1.1.0' }])
    await auditEvents.settled()
    expect(await auditEvents.latest('mod.update_pending')).toMatchObject({
      actor: 'system',
      subject_id: 'linear',
      summary: 'Linear 1.1.0 now waits for your consent; updates no longer apply after a delay',
      detail: { mod: 'linear', version: '1.1.0', hash: delayed, reason: 'consent' },
    })
    const [line] = await sql<{ line: string }[]>`SELECT line FROM mod_log WHERE mod_id = 'linear'`
    expect(line?.line).toBe('Linear 1.1.0 now waits for your consent; updates no longer apply after a delay')
  })
})
