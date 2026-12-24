import { randomUUID } from 'node:crypto'
import type { TaskAccessView } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'

test('Scrub output starts off, turns on and off again from the access dialog', async ({ page, request }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Scrub'), paths.checkout, new Date().toISOString())
  await db.close()
  const scrubbing = async () => (await apiData<TaskAccessView>(request, `/tasks/${id}/access`)).scrub_output
  expect(await scrubbing()).toBe(false)
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  await page.getByRole('button', { name: 'Edit access' }).click()
  const access = page.getByRole('dialog', { name: /^Access of / })
  const row = access.getByRole('region', { name: 'Scrub output' })
  const toggle = row.getByRole('switch', { name: 'Scrub output' })
  await expect(toggle).not.toBeChecked()
  await expect(row).toContainText('Relayed results reach the model as is')
  await page.screenshot({ path: test.info().outputPath('scrub-off.png') })
  await toggle.click()
  await expect(toasts(page).filter({ hasText: 'Applies from the next tool result' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect(row).toContainText('Hides secrets in relayed results')
  await expect.poll(scrubbing).toBe(true)
  await page.screenshot({ path: test.info().outputPath('scrub-on.png') })
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect.poll(scrubbing).toBe(false)
})
