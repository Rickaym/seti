import { describe, expect, it, vi } from 'vitest'
import { now, sql, transaction } from './db.js'
import { announceUpdatesNowWaiting } from './mods/updates.js'
import { auditEvents } from './store/audit.js'
import { encodeFiles } from './store/mod-packages.js'
import { MIGRATIONS } from './store/schema.js'

const pushes = vi.hoisted(() => [] as { title: string }[])

vi.mock('./notifications.js', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return {
    ...real,
    pushToEveryDevice: async (payload: { title: string }) => {
      pushes.push(payload)
      return Promise.resolve(1)
    },
  }
})

const OLD_SHAPE = `
ALTER TABLE mod_install DROP COLUMN pending_unannounced;
ALTER TABLE mod_version DROP COLUMN ran_at;
ALTER TABLE mod_install ADD COLUMN update_delay_hours INTEGER NOT NULL DEFAULT 24
  CHECK (update_delay_hours BETWEEN 0 AND 168);
ALTER TABLE mod_install DROP CONSTRAINT mod_install_pending_reason_check;
ALTER TABLE mod_install ADD CONSTRAINT mod_install_pending_reason_check
  CHECK (pending_reason IN ('consent', 'delay'));
`

const CURRENT = 'a'.repeat(64)
const HASH_DIGIT = { consent: 'c', delay: 'd', none: 'e' } as const

async function version(modId: string, hash: string, label: string): Promise<void> {
  await sql`INSERT INTO mod_version (mod_id, hash, version, manifest, files, size, fetched_at)
    VALUES (${modId}, ${hash}, ${label}, ${sql.json({ id: modId, name: 'Linear' })}, ${encodeFiles(new Map())}, 2, ${now()})`
}

async function seed(modId: string, reason: 'consent' | 'delay' | null): Promise<string> {
  const at = now()
  const hash = HASH_DIGIT[reason ?? 'none'].repeat(64)
  await version(modId, hash, '1.1.0')
  await version(modId, CURRENT, '1.0.0')
  await sql`INSERT INTO mod_install (mod_id, source_kind, source, current_hash, pending_hash, pending_reason,
      pending_since, update_delay_hours, installed_at, updated_at)
    VALUES (${modId}, 'git', 'https://git.example.com/m.git', ${CURRENT},
      ${reason === null ? null : hash}, ${reason}, ${reason === null ? null : at}, 2, ${at}, ${at})`
  return hash
}

async function migrate(): Promise<void> {
  const migration = MIGRATIONS.find((entry) => entry.name === 'mod_updates_wait')
  await transaction(async (tx) => {
    await tx.unsafe(migration?.sql ?? '')
  })
}

const ranAt = async (modId: string) =>
  sql<{ hash: string; ran: boolean }[]>`SELECT hash, ran_at IS NOT NULL AS ran FROM mod_version
    WHERE mod_id = ${modId} ORDER BY hash`

describe('mod_updates_wait migration', () => {
  it('makes a version staged for its delay wait for consent, says so once, and drops the delay', async () => {
    await sql.unsafe(OLD_SHAPE)
    const delayed = await seed('linear', 'delay')
    await seed('asked', 'consent')
    const idle = await seed('idle', null)
    const earlier = 'f'.repeat(64)
    await version('idle', earlier, '0.9.0')
    await sql`INSERT INTO audit_event (at, actor, kind, subject_type, subject_id, summary, detail)
      VALUES (${now()}, 'user', 'mod.updated', 'mod', 'idle', 'Updated', ${JSON.stringify({ hash: earlier })})`
    const broken = `{not json "hash":"${idle}`
    await sql`INSERT INTO audit_event (at, actor, kind, subject_type, subject_id, summary, detail)
      VALUES (${now()}, 'user', 'mod.updated', 'mod', 'idle', 'Imported', ${broken})`
    await migrate()

    const rows = await sql<{ mod_id: string; pending_reason: string | null; pending_unannounced: boolean }[]>`
      SELECT mod_id, pending_reason, pending_unannounced FROM mod_install ORDER BY mod_id`
    expect(rows).toEqual([
      { mod_id: 'asked', pending_reason: 'consent', pending_unannounced: false },
      { mod_id: 'idle', pending_reason: null, pending_unannounced: false },
      { mod_id: 'linear', pending_reason: 'consent', pending_unannounced: true },
    ])
    await expect(sql`UPDATE mod_install SET pending_reason = 'delay' WHERE mod_id = 'linear'`).rejects.toThrow(
      /check constraint/,
    )
    const column = await sql`SELECT 1 FROM information_schema.columns
      WHERE table_name = 'mod_install' AND column_name = 'update_delay_hours'`
    expect(column).toHaveLength(0)
    expect(await ranAt('idle')).toEqual([
      { hash: CURRENT, ran: true },
      { hash: idle, ran: false },
      { hash: earlier, ran: true },
    ])

    expect(await sql`SELECT 1 FROM audit_event WHERE kind = 'mod.update_pending'`).toHaveLength(0)
    await announceUpdatesNowWaiting()
    await announceUpdatesNowWaiting()
    await auditEvents.settled()
    expect(await auditEvents.latest('mod.update_pending')).toMatchObject({
      actor: 'system',
      subject_id: 'linear',
      summary: 'Linear 1.1.0 now waits for your consent; updates no longer apply after a delay',
      detail: { mod: 'linear', version: '1.1.0', hash: delayed, reason: 'consent' },
    })
    const [line] = await sql<{ line: string }[]>`SELECT line FROM mod_log WHERE mod_id = 'linear'`
    expect(line?.line).toBe('Linear 1.1.0 now waits for your consent; updates no longer apply after a delay')
    expect(pushes.map((push) => push.title)).toEqual(['Linear 1.1.0 waits for you'])
  })
})
