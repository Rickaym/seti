import { describe, expect, it } from 'vitest'
import type { Db } from './db.js'
import { migrateWith } from './test-migration.js'

const IN_USE = `INSERT INTO user_settings (id, name, updated_at) VALUES (1, 'Sam', 'x');`

const read = async (sql: Db) =>
  (await sql<{ value: unknown }[]>`SELECT value FROM mod_settings WHERE mod_id = 'weather' AND key = 'weather'`).map(
    (row) => row.value,
  )

describe('the migration that starts weather lookups off on a new install', () => {
  it('stores nothing on a new install, so the off default holds', async () => {
    expect(await migrateWith('weather_lookups_off', '', read)).toEqual([])
  })

  it('keeps lookups on for an install in use that never chose, and runs twice without harm', async () => {
    expect(await migrateWith('weather_lookups_off', IN_USE, read, 2)).toEqual([true])
  })

  it("keeps the user's own choice", async () => {
    const off = `${IN_USE} INSERT INTO mod_settings (mod_id, key, value, updated_at)
      VALUES ('weather', 'weather', 'false', 'x');`
    expect(await migrateWith('weather_lookups_off', off, read)).toEqual([false])
  })
})
