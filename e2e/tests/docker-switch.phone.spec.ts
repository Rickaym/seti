import { randomUUID } from 'node:crypto'
import type { DockerAccess, Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('the Docker switch fits a phone and turns on with a tap after its confirmation', async ({ page, request }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Phone docker'), paths.checkout, new Date().toISOString())
  await db.close()
  await page.route(`**/api/tasks/${id}/access`, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: { docker: DockerAccess } & Record<string, unknown> }
    const docker = { ...body.data.docker, unavailable: null }
    await route.fulfill({ response: answer, json: { ...body, data: { ...body.data, docker } } })
  })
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

test('on a phone, another agent holding the slice shows as a wrapped reason line', async ({ page, request }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Phone docker waits'), paths.checkout, new Date().toISOString())
  await db.close()
  expect((await request.patch(`/api/tasks/${id}`, { data: { docker: true } })).ok()).toBe(true)
  await page.route(`**/api/tasks/${id}/access`, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: { docker: DockerAccess } & Record<string, unknown> }
    const docker = { ...body.data.docker, unavailable: 'in_use', holders: ['A long-running QA agent'] }
    await route.fulfill({ response: answer, json: { ...body, data: { ...body.data, docker } } })
  })
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  const edit = page.getByRole('button', { name: 'Edit access' })
  await edit.scrollIntoViewIfNeeded()
  await edit.tap()
  const row = page.getByRole('dialog', { name: /^Access of / }).getByRole('region', { name: 'Docker' })
  await row.scrollIntoViewIfNeeded()
  await expect(row).toContainText('Docker is in use by A long-running QA agent; this host allows one at a time')
  await expectFitsPhone(page, 'access dialog with Docker in use elsewhere')
  await page.screenshot({ path: test.info().outputPath('docker-in-use-phone.png') })
})
