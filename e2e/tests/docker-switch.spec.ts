import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { DockerAccess, DockerUnavailable, Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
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

/** Sets what this machine says of the agent's engine, whatever the test host has installed. */
async function hostSays(page: Page, id: string, state: Partial<DockerAccess>) {
  await page.route(`**/api/tasks/${id}/access`, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: { docker: DockerAccess } & Record<string, unknown> }
    const docker = { ...body.data.docker, ...state }
    await route.fulfill({ response: answer, json: { ...body, data: { ...body.data, docker } } })
  })
}

const hostCan = async (page: Page, id: string, unavailable: DockerUnavailable | null) =>
  hostSays(page, id, { unavailable })

test('Docker starts off, turns on after a confirmation that says what it gives, and off again', async ({
  page,
  request,
}) => {
  const id = await seed('Docker')
  expect((await apiData<Task>(request, `/tasks/${id}`)).docker).toBe(false)
  await hostCan(page, id, null)
  const access = await openAccess(page, id)
  const row = access.getByRole('region', { name: 'Docker' })
  const toggle = row.getByRole('switch', { name: 'Docker' })
  await expect(toggle).not.toBeChecked()
  await expect(row).toContainText('No containers')
  await page.screenshot({ path: test.info().outputPath('docker-off.png') })
  await toggle.click()
  const confirm = page.getByRole('dialog', { name: 'Turn Docker on' })
  await expect(confirm).toContainText('containers see only its folders')
  await expect(confirm).toContainText('reach the internet only through its allowlist')
  await expect(confirm).toContainText('registries and package hosts they use must be on')
  await expect(confirm).toContainText('restarts its engine at the agent')
  await page.screenshot({ path: test.info().outputPath('docker-confirm.png') })
  await confirm.getByRole('button', { name: 'Turn on' }).click()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect(row).toContainText('Own engine and localhost')
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).docker).toBe(true)
  const host = await apiData<{ docker: DockerAccess }>(request, `/tasks/${id}/access`)
  expect(host.docker.unavailable).toBe('no_uidmap')
  await page.screenshot({ path: test.info().outputPath('docker-on.png') })
  await access.getByRole('button', { name: 'Close' }).click()
  await expect(
    page.getByText('Docker on from the next turn: a container engine of its own behind its sandbox'),
  ).toBeVisible()
  await openAgentSettings(page, 'Access')
  await expect(page.getByRole('list', { name: 'Access' })).toContainText('Docker')

  await page.getByRole('button', { name: 'Edit access' }).click()
  await toggle.click()
  const off = page.getByRole('dialog', { name: 'Turn Docker off' })
  await expect(off).toContainText('Stops its engine and removes its containers, images and volumes')
  await off.getByRole('button', { name: 'Turn off' }).click()
  await expect(toggle).not.toBeChecked()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).docker).toBe(false)
})

test('an unsandboxed agent shows that Docker follows the user, with no switch', async ({ page, request }) => {
  const id = await seed('Docker host')
  expect((await request.patch(`/api/tasks/${id}`, { data: { sandbox: false } })).ok()).toBe(true)
  const row = (await openAccess(page, id)).getByRole('region', { name: 'Docker' })
  await expect(row).toContainText('Outside the sandbox: as you')
  await expect(row.getByRole('switch')).toHaveCount(0)
})

test('on a machine without uidmap the switch is off and disabled, and says why', async ({ page }) => {
  const id = await seed('No uidmap')
  await hostCan(page, id, 'no_uidmap')
  const row = (await openAccess(page, id)).getByRole('region', { name: 'Docker' })
  await expect(row).toContainText('Not on this machine')
  await expect(row.getByRole('switch', { name: 'Docker' })).toBeDisabled()
  await row.getByText('Docker', { exact: true }).hover()
  await expect(page.getByRole('tooltip')).toContainText('Needs the uidmap package')
  await page.screenshot({ path: test.info().outputPath('docker-unavailable.png') })
})

test('another agent holding the only id slice reads as the reason, not as running, and can still go off', async ({
  page,
  request,
}) => {
  const id = await seed('Docker waits')
  expect((await request.patch(`/api/tasks/${id}`, { data: { docker: true } })).ok()).toBe(true)
  await hostSays(page, id, { unavailable: 'in_use', holders: ['QA runner'] })
  const access = await openAccess(page, id)
  const row = access.getByRole('region', { name: 'Docker' })
  await expect(row).toContainText('Docker is in use by QA runner; this host allows one at a time')
  await expect(row).not.toContainText('Own engine and localhost')
  await expect(row.getByRole('switch', { name: 'Docker' })).toBeEnabled()
  await page.screenshot({ path: test.info().outputPath('docker-in-use.png') })
  await access.getByRole('button', { name: 'Close' }).click()
  await openAgentSettings(page, 'Access')
  const chips = page.getByRole('list', { name: 'Access' })
  await expect(chips).toBeVisible()
  await expect(chips).not.toContainText('Docker')
})

test('an engine Seti stopped for its storage says so and what starts it again', async ({ page, request }) => {
  const id = await seed('Docker stopped')
  expect((await request.patch(`/api/tasks/${id}`, { data: { docker: true } })).ok()).toBe(true)
  const stopped = {
    kind: 'cap' as const,
    why: 'Its containers, images and volumes passed 20 GB',
    lever: 'It stays stopped until Docker is turned off, which removes its storage, and on',
  }
  await hostSays(page, id, { unavailable: null, stopped })
  const row = (await openAccess(page, id)).getByRole('region', { name: 'Docker' })
  await expect(row).toContainText('Stopped: Its containers, images and volumes passed 20 GB')
  await expect(row).toContainText('stays stopped until Docker is turned off')
  await page.screenshot({ path: test.info().outputPath('docker-stopped.png') })
})
