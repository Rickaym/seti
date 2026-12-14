import { randomUUID } from 'node:crypto'
import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { moreRows, pickMore } from './support/calm-header.js'
import { apiData, expect, test, toasts } from './support/fixtures.js'

const seedTask = async (title: string, ageMinutes: number) =>
  seedIdleAgent(title, { at: new Date(Date.now() - ageMinutes * 60_000).toISOString() })

test('pinning an agent from its header lists it first and survives a reload', async ({ page, request }) => {
  const tag = randomUUID().slice(0, 8)
  const old = await seedTask(`E2E pinned ${tag}`, 60 * 24 * 30)
  const newer = await seedTask(`E2E newer ${tag}`, 1)
  await page.goto(`/#agents/${old}`)
  expect(await moreRows(page)).toContain('Pin')
  await pickMore(page, /^Pin$/)
  await expect(toasts(page).filter({ hasText: `Pinned "E2E pinned ${tag}"` })).toBeVisible()
  await expect.poll(async () => moreRows(page)).toContain('Unpin')
  expect((await apiData<Task>(request, `/tasks/${old}`)).pinned).toBe(true)

  await page.reload()
  const order = async () =>
    page.locator('[data-task-id]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-task-id')))
  await expect
    .poll(async () => {
      const ids = await order()
      return ids.includes(old) && ids.indexOf(old) < ids.indexOf(newer)
    })
    .toBe(true)
  await expect(page.locator(`[data-task-id="${old}"]`)).toHaveAttribute('data-pinned', 'true')
  await expect(page.locator(`[data-task-id="${old}"]`).getByLabel('Pinned', { exact: true })).toHaveCount(0)

  await pickMore(page, /^Unpin$/)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${old}`)).pinned).toBe(false)
})
