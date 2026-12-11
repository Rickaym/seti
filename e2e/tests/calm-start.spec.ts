import type { Page } from '@playwright/test'
import type { ContextPackSummary } from '@seti/shared'
import { fontOf } from './support/calm-layout.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { newRole, removePacks } from './support/roles.js'
import { seedAgent } from './support/share-target.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const box = (page: Page) => main(page).getByTestId('message-box')

async function archived(page: Page, title: string): Promise<string> {
  const id = await seedAgent(title)
  const response = await page.request.post(`/api/tasks/${id}/archive`, { data: { remove_worktree: true } })
  expect(response.ok(), 'POST /archive').toBe(true)
  return id
}

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('the start page is the chat box under a greeting, with its facts as chips and a role', async ({
    page,
    request,
  }) => {
    const role = await newRole(request, 'Calm starter', 'owns the API')
    await page.goto('/#agents/new')
    const greeting = main(page).getByRole('heading', { name: /^Your move/, level: 2 })
    expect(await fontOf(greeting)).toContain('Source Serif 4')
    await expect(box(page)).toHaveCSS('border-top-left-radius', '22px')

    const sandbox = main(page).getByRole('button', { name: 'Sandbox', exact: true })
    await expect(sandbox).toHaveAttribute('aria-pressed', 'true')
    await expect(sandbox).toHaveText('Sandboxed')
    await sandbox.click()
    await expect(sandbox).toHaveText('Unsandboxed')
    await sandbox.click()
    await expect(sandbox).toHaveAttribute('aria-pressed', 'true')

    await box(page).getByRole('combobox', { name: 'Role' }).click()
    await page.getByRole('option', { name: role.name }).click()
    await page.route('**/api/tasks/start', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue()
    })
    await main(page).getByLabel('Message').fill('Rate limit the search endpoint')
    await main(page).getByLabel('Message').press('Enter')
    await expect(main(page).getByRole('status').filter({ hasText: 'Setting up the agent' })).toBeVisible()
    await expect(main(page).getByText('Rate limit the search endpoint', { exact: true })).toBeVisible()
    await expect(page).toHaveURL(/#agents\/[\da-f-]{36}$/)
    const id = new URL(page.url()).hash.split('/')[1] ?? ''
    const packs = await apiData<ContextPackSummary[]>(request, `/tasks/${id}/context-packs`)
    expect(packs.map((pack) => pack.id)).toContain(role.id)
    await page.goto('/#agents')
    expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
    await removePacks(request, [role])
  })

  test('Import in the start page opens the sessions to import', async ({ page }) => {
    await page.goto('/#agents/new')
    await main(page).getByRole('button', { name: 'Import' }).click()
    const dialog = page.getByRole('dialog', { name: 'Import sessions' })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('an archived agent reads as its chat, says Restore continues it, and restores', async ({ page }) => {
    const title = unique('Calm archived')
    const id = await archived(page, title)
    await page.goto(`/#agents/${id}`)
    await expect(main(page).getByRole('status', { name: 'Archived agent' })).toContainText('Read-only until restored')
    await expect(main(page).getByText(/^Restore to continue/)).toBeVisible()
    await expect(main(page).getByText('archived', { exact: true })).toHaveCount(0)
    await main(page).getByRole('button', { name: 'Restore' }).click()
    await expect(main(page).getByRole('status', { name: 'Archived agent' })).toHaveCount(0)
  })
})

test('with the Calm layout off the start page and an archived agent keep their classic look', async ({ page }) => {
  await page.goto('/#agents/new')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await expect(main(page).getByRole('heading', { name: /^Your move/, level: 1 })).toBeVisible()
  await expect(box(page)).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'Sandbox', exact: true })).toHaveText('')
  await expect(main(page).getByRole('combobox', { name: 'Role' })).toHaveCount(0)

  const id = await archived(page, unique('Classic archived'))
  await page.goto(`/#agents/${id}`)
  await page.reload()
  await expect(main(page).getByText('archived', { exact: true })).toBeVisible()
  await expect(main(page).getByText(/^Restore to continue/)).toBeHidden()
})
