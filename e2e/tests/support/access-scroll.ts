import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openAgentSettings } from './agent-settings.js'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { unique } from './fixtures.js'

/** How many hosts an agent gathers after a few weeks of approved requests. */
export const MANY_HOSTS = 60

/** An idle agent the user allowed `MANY_HOSTS` hosts of its own. */
export async function agentWithManyHosts(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, unique(title), paths.checkout, at)
  for (let n = 1; n <= MANY_HOSTS; n++) {
    await db.run(
      'INSERT INTO task_allowed_host (task_id, entry, added_at) VALUES (?, ?, ?)',
      id,
      `api${String(n).padStart(2, '0')}.example-service.test`,
      at,
    )
  }
  await db.close()
  return id
}

/** Opens the agent's access edit view from the Access tab of its settings. */
export async function openAccessEdit(page: Page, id: string): Promise<Locator> {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  const edit = page.getByRole('button', { name: 'Edit access' })
  await edit.scrollIntoViewIfNeeded()
  await edit.click()
  return page.getByRole('dialog', { name: /^Access of / })
}

/** The elements from `control` up to its dialog, inclusive, that scroll their content. */
export const scrollersAbove = async (control: Locator): Promise<number> =>
  control.evaluate((el) => {
    let count = 0
    for (let at = el.parentElement; at !== null; at = at.parentElement) {
      const overflow = getComputedStyle(at).overflowY
      if (overflow === 'auto' || overflow === 'scroll') {
        count += 1
      }
      if (at.getAttribute('role') === 'dialog') {
        break
      }
    }
    return count
  })
