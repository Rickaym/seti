import { randomUUID } from 'node:crypto'
import { STARTS_NONE_WORKERS_OFF, type Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('the Workers switch fits a phone, starts off and turns on with a tap', async ({ page, request }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Phone workers'), paths.checkout, new Date().toISOString())
  await db.close()
  expect((await apiData<Task>(request, `/tasks/${id}`)).workers).toBe(false)
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  const edit = page.getByRole('button', { name: 'Edit access' })
  await edit.scrollIntoViewIfNeeded()
  await edit.tap()
  const access = page.getByRole('dialog', { name: /^Access of / })
  const row = access.getByRole('region', { name: 'Workers' })
  await expect(row).toBeInViewport()
  await expect(row).toContainText("Uses its runtime's own subagents")
  await expectFitsPhone(page, 'access dialog with the Workers switch')
  const toggle = row.getByRole('switch', { name: 'Workers' })
  const startsNone = access.getByRole('region', { name: 'Seti control' }).getByText(STARTS_NONE_WORKERS_OFF)
  await expect(toggle).not.toBeChecked()
  await expect(startsNone).toBeInViewport()
  await page.screenshot({ path: test.info().outputPath('workers-off-phone.png') })
  await toggle.tap()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect(startsNone).toBeHidden()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).workers).toBe(true)
  await page.screenshot({ path: test.info().outputPath('workers-on-phone.png') })
})
