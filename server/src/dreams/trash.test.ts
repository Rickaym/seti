import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { NO_DISK_HEALTH, type DiskHealth, type TrashItem } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { TRASH_ROOT } from '../config.js'
import { sql, tasks } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { dreamRuns } from '../store/dreams.js'
import { createScratchDir } from '../task-location.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { sweepTrash } from './trash.js'

const disk = vi.hoisted(() => ({ health: null as DiskHealth | null }))
vi.mock('../disk-watch.js', async (importOriginal) => {
  const real = await importOriginal<{ diskHealth: () => DiskHealth }>()
  return { ...real, diskHealth: () => disk.health ?? real.diskHealth() }
})

const app = createApp()
const { send } = userApi(app)
const DAY_MS = 24 * 60 * 60_000

/** An item an earlier dream's tidy moved into the trash, with its file in a slot of its own. */
async function trashed(title: string): Promise<{ id: number; original: string }> {
  const id = randomUUID()
  const cwd = createScratchDir(id, title)
  await tasks.insert({ id, title, repo_id: null, cwd, worktree: false, pr_urls: [], sandbox: true })
  const run = await dreamRuns.start({ task_id: id, night: '2026-12-01', kind: 'nightly', model: 'm' })
  const original = path.join(cwd, 'old.zip')
  fs.mkdirSync(TRASH_ROOT, { recursive: true })
  const slot = fs.mkdtempSync(path.join(TRASH_ROOT, 'p-'))
  const inTrash = path.join(slot, 'old.zip')
  fs.writeFileSync(inTrash, 'zip')
  const at = new Date().toISOString()
  const keep = new Date(Date.now() + 14 * DAY_MS).toISOString()
  const [proposal] = await sql<{ id: number }[]>`INSERT INTO dream_proposal
      (run_id, task_id, kind, target, reason, bytes, state, created_at, decided_at)
    VALUES (${run.id}, ${id}, 'trash', ${original}, 'stale', 3, 'trashed', ${at}, ${at}) RETURNING id`
  const [item] = await sql<{ id: number }[]>`INSERT INTO trash_item
      (task_id, proposal_id, kind, original_path, trash_path, bytes, created_at, purge_after)
    VALUES (${id}, ${proposal?.id ?? 0}, 'trash', ${original}, ${inTrash}, 3, ${at}, ${keep}) RETURNING id`
  return { id: Number(item?.id), original }
}

const listed = async (id: number) =>
  ((await send('GET', '/trash')).data as TrashItem[]).some((entry) => entry.id === id)

describe('the trash a dream tidy filled before it stopped', () => {
  it('restores an item to where it was, for the EA after the user yes', async () => {
    const item = await trashed('Restorer')
    expect((await send('POST', `/trash/${String(item.id)}/restore`, {}, EA_AUTH)).status).toBe(200)
    expect(fs.readFileSync(item.original, 'utf8')).toBe('zip')
    expect(await listed(item.id)).toBe(false)
  })

  it('keeps an item 14 days, and 3 while a disk is at warning', async () => {
    const item = await trashed('Sweeper')
    await sql`UPDATE trash_item SET created_at = ${new Date(Date.now() - 4 * DAY_MS).toISOString()} WHERE id = ${item.id}`

    await sweepTrash()
    expect(await listed(item.id)).toBe(true)

    disk.health = { ...NO_DISK_HEALTH, level: 'warning' }
    await sweepTrash()
    disk.health = null
    expect(await listed(item.id)).toBe(false)
    expect((await auditEvents.latest('dream.trash_purged'))?.detail).toMatchObject({ tight: true })
  })
})
