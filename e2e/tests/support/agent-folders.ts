import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext, Page } from '@playwright/test'
import type { CommandCatalog } from '@seti/shared'
import { openSeedDb } from './db.js'
import { EA_HEADERS, paths } from './env.js'
import { apiData, expect } from './fixtures.js'

/** A folder holding one skill in `.claude/skills`, as another repo of the user's would. */
export function skillFolder(): { dir: string; skill: string } {
  const suffix = randomUUID().slice(0, 8)
  const dir = path.join(paths.root, `hiring-${suffix}`)
  const skill = `onboarding-${suffix}`
  fs.mkdirSync(path.join(dir, '.claude', 'skills', skill), { recursive: true })
  fs.writeFileSync(
    path.join(dir, '.claude', 'skills', skill, 'SKILL.md'),
    `---\nname: ${skill}\ndescription: Onboards a new hire\n---\n\nWelcome them.\n`,
  )
  return { dir, skill }
}

/** An idle agent in its own directory, written straight into the database. */
export async function seedAgent(): Promise<string> {
  const cwd = path.join(paths.root, `folders-agent-${randomUUID().slice(0, 8)}`)
  fs.mkdirSync(cwd)
  const db = openSeedDb()
  const id = randomUUID()
  const ts = new Date().toISOString()
  await db.run(
    `INSERT INTO task (id, title, repo_id, cwd, worktree, status, created_at, updated_at)
     VALUES (?, 'Folders agent', NULL, ?, 0, 'idle', ?, ?)`,
    id,
    cwd,
    ts,
    ts,
  )
  await db.message(id, 'prompt', JSON.stringify({ text: 'Seeded prompt for the folders agent.' }), ts)
  await db.close()
  return id
}

const commandNames = async (request: APIRequestContext, taskId: string) => {
  const catalog = await apiData<CommandCatalog>(request, `/tasks/${taskId}/commands`)
  return catalog.fresh && !catalog.approximate ? catalog.commands.map((command) => command.name) : []
}

/** Waits until the agent's menu was probed once, so a later list shows a change. */
export async function menuProbed(request: APIRequestContext, taskId: string, skill: string): Promise<void> {
  await expect.poll(async () => commandNames(request, taskId), { timeout: 90_000 }).toContain('compact')
  expect(await commandNames(request, taskId)).not.toContain(skill)
}

/** The EA's own token cannot give an agent a folder. */
export async function expectEaRefused(request: APIRequestContext, taskId: string, dir: string): Promise<void> {
  const res = await request.post(`/api/tasks/${taskId}/folders`, { data: { path: dir }, headers: EA_HEADERS })
  expect(res.status()).toBe(403)
}

/** The skill shows in the reply box's command menu. */
export async function expectSkillInMenu(page: Page, skill: string): Promise<void> {
  await page.getByRole('combobox', { name: 'Reply' }).fill('/onboarding')
  const list = page.getByRole('listbox', { name: 'Command suggestions' })
  await expect(list.getByRole('option', { name: new RegExp(`/${skill}`) })).toBeVisible({ timeout: 90_000 })
  await page.getByRole('combobox', { name: 'Reply' }).fill('')
}
