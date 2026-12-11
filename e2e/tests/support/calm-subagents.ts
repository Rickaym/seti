import type { APIRequestContext, Page } from '@playwright/test'
import { stopAndArchive } from './archive-agents.js'
import { paths } from './env.js'
import { expect, unique } from './fixtures.js'
import { SEEDS, seedTask } from './subtasks.js'

/** An agent that fanned out to three subagents, one with a nested subagent of its own. */
export async function seedFanOut(): Promise<{ id: string; title: string }> {
  const title = unique('Fan out release checks')
  return { id: await seedTask(title, paths.checkout, SEEDS.fanOut()), title }
}

/** Archives the agent and opens it, reloading so the archived list has it. */
export async function openArchived(page: Page, request: APIRequestContext, id: string): Promise<void> {
  await stopAndArchive(request, [id])
  await page.goto(`/#agents/${id}`)
  await page.reload()
  await expect(page.getByRole('status', { name: 'Archived agent' })).toBeVisible()
}
