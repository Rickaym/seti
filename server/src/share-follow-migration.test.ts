import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

const SEED = [
  `INSERT INTO task (id, title, cwd, status, created_at, updated_at) VALUES ('task', 'task', '/tmp', 'idle', 'x', 'x');`,
  `INSERT INTO share (id, token_hash, task_id, root, path, real_path, name, kind, mime, created_at, updated_at,
      expires_at, version, scan_override, render)
    VALUES ('old', 'hash-old', 'task', 'cwd', 'page.html', '/tmp/page.html', 'page.html', 'text', 'text/plain',
      '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z', 'z', 3, false, false);`,
].join('\n')

interface Migrated {
  follow: boolean
  published_at: string
  render: boolean
  held_reason: string | null
}

describe('the share follow migration', () => {
  it('keeps an existing link a frozen copy with its stored render, published when last updated', async () => {
    const rows = await migrateWith(
      'share_follow',
      SEED,
      async (tx) => tx<Migrated[]>`SELECT follow, published_at, render, held_reason FROM share`,
    )
    expect(rows).toEqual([
      { follow: false, published_at: '2026-11-02T00:00:00.000Z', render: false, held_reason: null },
    ])
  })
})
