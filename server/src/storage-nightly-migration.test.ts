import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { now, sql, tasks, transaction } from './db.js'
import { MIGRATIONS } from './store/schema.js'
import { nightlyCleanOff, storageSettings } from './store/storage.js'
import { workspaceRows } from './store/workspaces.js'

/** The tables as the release before the nightly clean left them. */
const OLD_SHAPE = `
ALTER TABLE storage_settings DROP COLUMN nightly;
DROP TABLE storage_clean_off;
DROP TABLE storage_sweep_night;
ALTER TABLE clone_sweep DROP COLUMN slimmed_at;
ALTER TABLE dream_night ADD COLUMN clones_until TEXT, ADD COLUMN clones_ended_at TEXT,
  ADD COLUMN clones_cut BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE dream_settings ADD COLUMN cleanups BOOLEAN NOT NULL DEFAULT false;
`

interface Before {
  dreaming: boolean
  tidy: boolean
  /** The automatic clean of idle agents; null when its settings were never saved. */
  autoClean: boolean | null
}

/** Resets to the old shape with Dreaming, Tidy and the automatic clean as given, then migrates. */
async function migrateFrom(before: Before): Promise<void> {
  await sql.unsafe(OLD_SHAPE)
  await sql`DELETE FROM storage_settings`
  await sql`DELETE FROM dream_settings`
  await sql`INSERT INTO dream_settings (id, enabled, zone, cleanups, updated_at)
    VALUES (1, ${before.dreaming}, 'UTC', ${before.tidy}, ${now()})`
  if (before.autoClean !== null) {
    await sql`INSERT INTO storage_settings (id, auto_clean, idle_days, updated_at)
      VALUES (1, ${before.autoClean}, 7, ${now()})`
  }
  const migration = MIGRATIONS.find((entry) => entry.name === 'storage_nightly_clean')
  await transaction(async (tx) => {
    await tx.unsafe(migration?.sql ?? '')
  })
}

describe('storage_nightly_clean migration', () => {
  it('turns the nightly clean on exactly where Dreaming and its Tidy swept, and keeps the idle clean as it was', async () => {
    await migrateFrom({ dreaming: true, tidy: true, autoClean: null })
    expect(await storageSettings.get()).toMatchObject({ enabled: false, nightly: true })

    await migrateFrom({ dreaming: true, tidy: true, autoClean: true })
    expect(await storageSettings.get()).toMatchObject({ enabled: true, idle_days: 7, nightly: true })

    await migrateFrom({ dreaming: true, tidy: false, autoClean: true })
    expect(await storageSettings.get()).toMatchObject({ enabled: true, nightly: false })

    await migrateFrom({ dreaming: false, tidy: true, autoClean: true })
    expect(await storageSettings.get()).toMatchObject({ enabled: true, nightly: false })

    await migrateFrom({ dreaming: false, tidy: false, autoClean: null })
    expect(await storageSettings.get()).toMatchObject({ enabled: false, nightly: false })
  })

  it('leaves the agents and workspaces switched out of Dreaming out of the nightly clean', async () => {
    const taskId = randomUUID()
    await tasks.insert({
      id: taskId,
      title: 'Kept out',
      repo_id: null,
      cwd: `/tmp/${taskId}`,
      worktree: false,
      pr_urls: [],
    })
    const workspaceId = randomUUID()
    await workspaceRows.insert({ id: workspaceId, name: 'Client', created_at: now() })
    await sql.unsafe(OLD_SHAPE)
    await sql`INSERT INTO dream_opt_out (task_id, created_at) VALUES (${taskId}, ${now()})`
    await sql`INSERT INTO dream_opt_out (workspace_id, created_at) VALUES (${workspaceId}, ${now()})`
    const migration = MIGRATIONS.find((entry) => entry.name === 'storage_nightly_clean')
    await transaction(async (tx) => {
      await tx.unsafe(migration?.sql ?? '')
    })

    const off = await nightlyCleanOff.get()
    expect([...off.tasks]).toEqual([taskId])
    expect([...off.workspaces]).toEqual([workspaceId])
  })
})
