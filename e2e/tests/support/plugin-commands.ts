import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import type { CommandCatalog, SetiPlugin } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { apiData, expect } from './fixtures.js'

export const PLUGIN_SKILL = 'e2e-kit:release-notes'

/** A local plugin folder holding one skill, so Claude Code lists it as `e2e-kit:release-notes`. */
function writePlugin(): string {
  const dir = path.join(paths.home, '.local', 'share', `plugin-${randomUUID().slice(0, 8)}`)
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ name: 'e2e-kit', version: '1.0.0', description: 'Skills for the e2e run' }),
  )
  fs.mkdirSync(path.join(dir, 'skills', 'release-notes'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'skills', 'release-notes', 'SKILL.md'),
    '---\nname: release-notes\ndescription: Drafts release notes from merged PRs\n---\n\nDraft the notes.\n',
  )
  return dir
}

/** An idle agent in its own directory, written straight into the database. */
export async function seedAgent(): Promise<string> {
  const cwd = path.join(paths.root, `plugin-agent-${randomUUID().slice(0, 8)}`)
  fs.mkdirSync(cwd)
  const db = openSeedDb()
  const id = randomUUID()
  const ts = new Date().toISOString()
  await db.run(
    `INSERT INTO task (id, title, repo_id, cwd, worktree, status, created_at, updated_at)
     VALUES (?, 'Plugin agent', NULL, ?, 0, 'idle', ?, ?)`,
    id,
    cwd,
    ts,
    ts,
  )
  await db.message(id, 'prompt', JSON.stringify({ text: 'Seeded prompt for the plugin agent.' }), ts)
  await db.close()
  return id
}

export const commandNames = async (request: APIRequestContext, taskId: string) => {
  const catalog = await apiData<CommandCatalog>(request, `/tasks/${taskId}/commands`)
  return catalog.fresh && !catalog.approximate ? catalog.commands.map((command) => command.name) : []
}

/**
 * A plugin off by default and an agent whose menu was listed without it, before the agent turns
 * it on. Returns the agent's id.
 */
export async function agentTurningOnPlugin(request: APIRequestContext): Promise<string> {
  const added = await request.post('/api/plugins/defaults', { data: { path: writePlugin() } })
  expect(added.ok(), 'POST /api/plugins/defaults').toBe(true)
  const plugin = ((await added.json()) as { data: SetiPlugin }).data
  const off = await request.patch(`/api/plugins/defaults/${plugin.id}`, { data: { enabled: false } })
  expect(off.ok(), 'PATCH /api/plugins/defaults').toBe(true)

  const taskId = await seedAgent()
  await expect.poll(async () => commandNames(request, taskId), { timeout: 90_000 }).toContain('compact')
  expect(await commandNames(request, taskId)).not.toContain(PLUGIN_SKILL)

  const on = await request.put(`/api/tasks/${taskId}/access`, {
    data: { kind: 'plugin', id: plugin.id, enabled: true },
  })
  expect(on.ok(), 'PUT /api/tasks/:id/access').toBe(true)
  return taskId
}
