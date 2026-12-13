import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

const SEED = `
  INSERT INTO task (id, title, cwd, status, created_at, updated_at) VALUES
    ('quiet', 'Quiet', '/tmp', 'idle', '2026-12-01', 'x'),
    ('loud', 'Loud', '/tmp', 'idle', '2026-12-01', 'x');
  INSERT INTO team_member (task_id, handle, muted, updated_at) VALUES
    ('quiet', 'quiet', 1, '2026-12-01'),
    ('loud', 'loud', 0, '2026-12-01');
  INSERT INTO team_message (id, author_kind, text, created_at) VALUES (1, 'user', '@all hi', '2026-12-01');
  INSERT INTO team_delivery (message_id, task_id, author_kind, mode, reason, created_at) VALUES
    (1, 'quiet', 'user', 'skipped', 'muted', '2026-12-01'),
    (1, 'loud', 'user', 'held', 'idle', '2026-12-01');`

describe('team_member_deafened migration', () => {
  it('keeps each old mute as deafened, mutes nobody, and renames the skip reason', async () => {
    const { members, reasons } = await migrateWith('team_member_deafened', SEED, async (tx) => ({
      members: await tx<{ task_id: string; deafened: number; muted: number }[]>`
        SELECT task_id, deafened, muted FROM team_member ORDER BY task_id`,
      reasons: (await tx<{ reason: string }[]>`SELECT reason FROM team_delivery ORDER BY id`).map((r) => r.reason),
    }))
    expect(members.map((row) => ({ ...row }))).toEqual([
      { task_id: 'loud', deafened: 0, muted: 0 },
      { task_id: 'quiet', deafened: 1, muted: 0 },
    ])
    expect(reasons).toEqual(['deafened', 'idle'])
  })
})
