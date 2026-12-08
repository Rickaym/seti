import { randomUUID } from 'node:crypto'
import type { Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { fakeDockerHost } from './support/fake-docker.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ serverEnv: { DOCKER_HOST: fakeDockerHost() } })

test('the Docker switch fits a phone and turns on with a tap after its confirmation', async ({ page, request }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Phone docker'), paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  const edit = page.getByRole('button', { name: 'Edit access' })
  await edit.scrollIntoViewIfNeeded()
  await edit.tap()
  const access = page.getByRole('dialog', { name: /^Access of / })
  const row = access.getByRole('region', { name: 'Docker' })
  await row.scrollIntoViewIfNeeded()
  await expect(row).toBeInViewport()
  await expectFitsPhone(page, 'access dialog with the Docker switch')
  const toggle = row.getByRole('switch', { name: 'Docker' })
  await expect(toggle).not.toBeChecked()
  await page.screenshot({ path: test.info().outputPath('docker-off-phone.png') })
  await toggle.tap()
  const confirm = page.getByRole('dialog', { name: 'Turn Docker on' })
  await expectFitsPhone(page, 'Docker confirmation')
  await page.screenshot({ path: test.info().outputPath('docker-confirm-phone.png') })
  await confirm.getByRole('button', { name: 'Turn on' }).tap()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).docker).toBe(true)
  await page.screenshot({ path: test.info().outputPath('docker-on-phone.png') })
})
