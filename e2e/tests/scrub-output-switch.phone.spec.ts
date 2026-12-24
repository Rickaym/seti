import { randomUUID } from 'node:crypto'
import type { TaskAccessView } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('the Scrub output switch fits a phone, starts off and turns on with a tap', async ({ page, request }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Phone scrub'), paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  const edit = page.getByRole('button', { name: 'Edit access' })
  await edit.scrollIntoViewIfNeeded()
  await edit.tap()
  const access = page.getByRole('dialog', { name: /^Access of / })
  const row = access.getByRole('region', { name: 'Scrub output' })
  await row.scrollIntoViewIfNeeded()
  await expect(row).toBeInViewport()
  await expect(row).toContainText('Relayed results reach the model as is')
  await expectFitsPhone(page, 'access dialog with the Scrub output switch')
  const toggle = row.getByRole('switch', { name: 'Scrub output' })
  await expect(toggle).not.toBeChecked()
  await page.screenshot({ path: test.info().outputPath('scrub-off-phone.png') })
  await toggle.tap()
  await expect(toasts(page).filter({ hasText: 'Applies from the next tool result' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect.poll(async () => (await apiData<TaskAccessView>(request, `/tasks/${id}/access`)).scrub_output).toBe(true)
  await page.screenshot({ path: test.info().outputPath('scrub-on-phone.png') })
})
