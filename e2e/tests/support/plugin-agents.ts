import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import type { SetiPlugin } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect, unique } from './fixtures.js'

/** A Seti default whose folder an agent began working in after it was added, and how to undo it. */
export interface AgentWritableDefault {
  name: string
  /** A second plugin folder beside it, which Seti refuses to add. */
  sibling: string
  folder: string
  shown: string
  cleanup: () => Promise<void>
}

function pluginFolder(root: string, name: string): string {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version: '1.0.0' }))
  return dir
}

/** Adds a default from a folder of the home, then seeds an agent working in that folder. */
export async function agentWritableDefault(request: APIRequestContext): Promise<AgentWritableDefault> {
  const shared = path.join(paths.home, unique('agent-plugins'))
  const name = unique('helper')
  const folder = pluginFolder(shared, name)
  const sibling = pluginFolder(shared, unique('sibling'))
  const response = await request.post('/api/plugins/defaults', { data: { path: folder } })
  expect(response.ok()).toBe(true)
  const plugin = ((await response.json()) as { data: SetiPlugin }).data
  const id = randomUUID()
  const at = new Date().toISOString()
  const db = openSeedDb()
  await db.run(
    `INSERT INTO task (id, title, repo_id, cwd, worktree, sandbox, home_access, status, created_at, updated_at)
     VALUES (?, ?, NULL, ?, 0, 1, FALSE, 'idle', ?, ?)`,
    id,
    unique('plugin writer'),
    shared,
    at,
    at,
  )
  await db.close()
  const shown = `~/${path.relative(paths.home, folder)}`
  return {
    name,
    sibling,
    folder,
    shown,
    cleanup: async () => {
      await request.delete(`/api/plugins/defaults/${plugin.id}`)
      await request.delete(`/api/tasks/${id}`)
    },
  }
}
