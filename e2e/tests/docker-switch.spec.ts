import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { fakeDockerHost } from './support/fake-docker.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'

async function seed(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique(title), paths.checkout, new Date().toISOString())
  await db.close()
  return id
}

async function openAccess(page: Page, id: string) {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  await page.getByRole('button', { name: 'Edit access' }).click()
  return page.getByRole('dialog', { name: /^Access of / })
}

test.use({ serverEnv: { DOCKER_HOST: fakeDockerHost() } })

test('Docker starts off, turns on after a confirmation that says what it gives, and off again', async ({
  page,
  request,
}) => {
  const id = await seed('Docker')
  expect((await apiData<Task>(request, `/tasks/${id}`)).docker).toBe(false)
  const access = await openAccess(page, id)
  const row = access.getByRole('region', { name: 'Docker' })
  const toggle = row.getByRole('switch', { name: 'Docker' })
  await expect(toggle).not.toBeChecked()
  await expect(row).toContainText('No containers')
  await page.screenshot({ path: test.info().outputPath('docker-off.png') })
  await toggle.click()
  const confirm = page.getByRole('dialog', { name: 'Turn Docker on' })
  await expect(confirm).toContainText('only its own containers')
  await expect(confirm).toContainText("use its network, outside the agent's allowlist")
  await page.screenshot({ path: test.info().outputPath('docker-confirm.png') })
  await confirm.getByRole('button', { name: 'Turn on' }).click()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect(row).toContainText('Own containers, folders read-only')
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).docker).toBe(true)
  await page.screenshot({ path: test.info().outputPath('docker-on.png') })
  await access.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByText("Docker on from the next turn: containers through Seti's guarded socket")).toBeVisible()
  await openAgentSettings(page, 'Access')
  await expect(page.getByRole('list', { name: 'Access' })).toContainText('Docker')

  await page.getByRole('button', { name: 'Edit access' }).click()
  await toggle.click()
  const off = page.getByRole('dialog', { name: 'Turn Docker off' })
  await expect(off).toContainText('Removes its containers, networks, volumes and built images')
  await off.getByRole('button', { name: 'Turn off' }).click()
  await expect(toggle).not.toBeChecked()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).docker).toBe(false)
})

test('an unsandboxed agent shows that Docker follows the user, with no switch', async ({ page, request }) => {
  const id = await seed('Docker host')
  expect((await request.patch(`/api/tasks/${id}`, { data: { sandbox: false } })).ok()).toBe(true)
  const row = (await openAccess(page, id)).getByRole('region', { name: 'Docker' })
  await expect(row).toContainText('Follows your user')
  await expect(row.getByRole('switch')).toHaveCount(0)
})

test('on a machine without Docker the switch is off and disabled, and says why', async ({ page }) => {
  const id = await seed('No docker')
  await page.route(`**/api/tasks/${id}/access`, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: Record<string, unknown> }
    await route.fulfill({
      response: answer,
      json: { ...body, data: { ...body.data, docker: { on: false, unavailable: 'no_daemon' } } },
    })
  })
  const row = (await openAccess(page, id)).getByRole('region', { name: 'Docker' })
  await expect(row).toContainText('No Docker on this machine')
  await expect(row.getByRole('switch', { name: 'Docker' })).toBeDisabled()
})
