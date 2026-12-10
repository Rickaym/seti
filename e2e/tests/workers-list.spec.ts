import { seedWorker, WORKER_BLOCKED } from './support/delegates.js'
import { paths } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'
import { needsYouList } from './support/frame.js'
import { SEEDS, seedTask } from './support/subtasks.js'

test("a worker shows in its parent's subagents list like a subagent and opens its own chat", async ({ page }) => {
  const parent = await seedTask(unique('Ledger lead'), paths.checkout, SEEDS.todos())
  const waitingTitle = unique('Worker ledger tests')
  const idleTitle = unique('Worker docs pass')
  const waiting = await seedWorker(parent, waitingTitle, WORKER_BLOCKED)
  const idle = await seedWorker(parent, idleTitle)
  await page.goto(`/#agents/${parent}`)
  const main = page.getByRole('main')
  const needsYou = needsYouList(page).locator(`[data-task-id="${waiting}"]`)
  await expect(needsYou).toContainText(WORKER_BLOCKED)
  await expect(main.locator(`[data-task-id="${parent}"]`)).toBeVisible()
  await expect(main.locator(`[data-task-id="${idle}"]`)).toHaveCount(0)

  await page.getByTestId('subagents-button').click()
  const popover = page.getByTestId('subagents-popover')
  await expect(popover).toContainText('3 subagents')
  const rows = popover.getByTestId('subagent-row')
  await expect(rows).toHaveCount(3)
  const native = rows.filter({ hasText: 'Read flaky test log' })
  const worker = rows.filter({ hasText: waitingTitle })
  await expect(rows.first()).toContainText(waitingTitle)
  await expect(worker).toContainText('gpt-5.5')
  await expect(worker.getByRole('img', { name: 'waits on you' })).toBeVisible()
  await expect(rows.filter({ hasText: idleTitle }).getByRole('img', { name: 'done' })).toBeVisible()
  expect(await worker.getAttribute('class')).toBe(await native.getAttribute('class'))
  const [nativeBox, workerBox] = await Promise.all([native.boundingBox(), worker.boundingBox()])
  expect(workerBox?.height).toBe(nativeBox?.height)
  expect(workerBox?.x).toBe(nativeBox?.x)
  await page.screenshot({ path: test.info().outputPath('workers-list-desktop.png') })

  await worker.click()
  await expect(page).toHaveURL(new RegExp(`#agents/${waiting}$`))
  await expect(page.getByRole('combobox', { name: 'Reply' })).toBeVisible()
})

test('the agent filter still finds a worker its parent lists', async ({ page }) => {
  const parent = await seedTask(unique('Filter lead'), paths.checkout, SEEDS.todos())
  const title = unique('Worker filtered')
  const worker = await seedWorker(parent, title)
  await page.goto('/#agents')
  const main = page.getByRole('main')
  await expect(main.locator(`[data-task-id="${parent}"]`)).toBeVisible()
  await expect(main.locator(`[data-task-id="${worker}"]`)).toHaveCount(0)
  await main.getByRole('button', { name: 'Filter agents' }).click()
  await main.getByRole('searchbox', { name: 'Filter agents' }).fill(title)
  await expect(main.locator(`[data-task-id="${worker}"]`)).toBeVisible()
})
