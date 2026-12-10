import { AWS_SETTINGS_DEFAULT } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { sql } from './db.js'
import { MIGRATIONS } from './store/schema.js'

const OLD_STAMP = '2026-01-05T10:00:00.000Z'

const region = async () =>
  (await sql<{ aws_region: string }[]>`SELECT aws_region FROM credential_profile WHERE id = 'default'`)[0]?.aws_region

/** Puts the Default credential back as an install made before the migration left it. */
async function seedDefault(fields: { role: string | null; updatedAt: string }) {
  await sql`UPDATE credential_profile SET aws_region = 'eu-central-1', aws_role_arn = ${fields.role},
    created_at = ${OLD_STAMP}, updated_at = ${fields.updatedAt} WHERE id = 'default'`
}

async function runMigration() {
  const migration = MIGRATIONS.find((entry) => entry.name === 'default_credential_region')
  await sql.unsafe(migration?.sql ?? '')
}

describe('default_credential_region migration', () => {
  it('gives a fresh install the region new credentials take', async () => {
    expect(await region()).toBe(AWS_SETTINGS_DEFAULT.region)
  })

  it('leaves an existing Default that was never saved on its stored region', async () => {
    await seedDefault({ role: null, updatedAt: OLD_STAMP })
    await runMigration()
    expect(await region()).toBe('eu-central-1')
  })

  it('leaves a Default the user saved, or one with a role, as it is', async () => {
    await seedDefault({ role: null, updatedAt: '2026-02-01T08:00:00.000Z' })
    await runMigration()
    expect(await region()).toBe('eu-central-1')

    await seedDefault({ role: 'arn:aws:iam::123456789012:role/agents', updatedAt: OLD_STAMP })
    await runMigration()
    expect(await region()).toBe('eu-central-1')
  })
})
