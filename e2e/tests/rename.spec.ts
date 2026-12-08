import { randomUUID } from 'node:crypto'
import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { apiData, expect, test, toasts } from './support/fixtures.js'

test('renames an agent from its header, and Escape cancels', async ({ page, request }) => {
  const tag = randomUUID().slice(0, 8)
  const id = await seedIdleAgent(`E2E old name ${tag}`)
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')

  await main.getByRole('button', { name: 'Rename agent' }).click()
  const name = main.getByLabel('Agent name')
  await name.fill('Scrapped name')
  await name.press('Escape')
  await expect(main.getByRole('heading', { name: `E2E old name ${tag}` })).toBeVisible()

  await main.getByRole('button', { name: 'Rename agent' }).click()
  await main.getByLabel('Agent name').fill(`E2E new name ${tag}`)
  await main.getByLabel('Agent name').press('Enter')
  await expect(toasts(page).filter({ hasText: `Renamed to "E2E new name ${tag}"` })).toBeVisible()
  await expect(main.getByRole('heading', { name: `E2E new name ${tag}` })).toBeVisible()
  await expect(page.locator(`[data-task-id="${id}"]`)).toContainText(`E2E new name ${tag}`)
  expect((await apiData<Task>(request, `/tasks/${id}`)).title).toBe(`E2E new name ${tag}`)
})
