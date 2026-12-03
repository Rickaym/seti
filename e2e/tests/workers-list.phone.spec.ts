import { seedWorker, WORKER_BLOCKED } from './support/delegates.js'
import { paths } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'
import { tapMoreAction } from './support/phone-agent.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { SEEDS, seedTask } from './support/subtasks.js'

test("a phone lists a worker in its parent's Subagents sheet and opens its chat with a tap", async ({ page }) => {
  const parent = await seedTask(unique('Phone ledger lead'), paths.checkout, SEEDS.todos())
  const title = unique('Phone worker tests')
  const worker = await seedWorker(parent, title, WORKER_BLOCKED)
  await page.goto('/#agents')
  const main = page.getByRole('main')
  await expect(main.getByRole('region', { name: 'Needs you' }).locator(`[data-task-id="${worker}"]`)).toBeVisible()
  await expect(main.getByRole('region', { name: 'Needs you' })).toContainText(WORKER_BLOCKED)

  await page.goto(`/#agents/${parent}`)
  await tapMoreAction(page, 'Subagents')
  const sheet = page.getByTestId('subagents-sheet')
  await expect(sheet).toContainText('2 subagents')
  const rows = sheet.getByTestId('subagent-row')
  await expect(rows).toHaveCount(2)
  const native = rows.filter({ hasText: 'Read flaky test log' })
  const row = rows.filter({ hasText: title })
  expect(await row.getAttribute('class')).toBe(await native.getAttribute('class'))
  expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await expectFitsPhone(page, "a parent's Subagents sheet with a worker")
  await page.screenshot({ path: test.info().outputPath('workers-list-phone.png') })
  await row.tap()
  await expect(sheet).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`#agents/${worker}$`))
  await expect(page.getByRole('combobox', { name: 'Reply' })).toBeVisible()
})
