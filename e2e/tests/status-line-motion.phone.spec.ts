import { expect, test, unique } from './support/fixtures.js'
import { lineAnimations, runningAgent, takeLineMarks, updateAgent, watchLineMarks } from './support/line-motion.js'
import { expectFitsPhone } from './support/phone-layout.js'

const FIRST = 'Review the PR and line up the hotfix pick'
const SECOND = 'Cherry-pick the hotfix onto main'
const THIRD = 'Wait for the release checks'
const FOURTH = 'Tag the release'

test('on a phone an agent line is written in on its row and under its name, and never on load', async ({ page }) => {
  const title = unique('Phone line motion')
  const id = await runningAgent(title, FIRST)
  await watchLineMarks(page)
  await page.goto('/#agents')
  const row = page.getByRole('main').locator(`[data-task-id="${id}"]`)
  const inRow = row.getByTestId('status-line')
  await expect(inRow).toHaveText(FIRST)
  await updateAgent(id, 'title', `${title} renamed`)
  await expect(row.locator('[data-row-title]')).toHaveText(`${title} renamed`, { timeout: 15_000 })
  expect(await takeLineMarks(page), 'nothing moves on first load or on the same line').toEqual([])

  await updateAgent(id, 'status_line', SECOND)
  await expect(inRow).toHaveText(SECOND, { timeout: 15_000 })
  expect(await takeLineMarks(page), 'the row writes the new line in').toEqual([
    { mode: 'swap', text: SECOND, inRow: true, animations: 1 },
  ])
  await expect(inRow).not.toHaveAttribute('data-changing')
  await expectFitsPhone(page, 'the agent list after a line changed')

  await page.goto(`/#agents/${id}`)
  const header = page.getByTestId('agent-header')
  await expect(header).toContainText(SECOND)
  expect(await takeLineMarks(page), 'opening the agent moves nothing').toEqual([])
  await updateAgent(id, 'status_line', THIRD)
  await expect(header).toContainText(THIRD, { timeout: 15_000 })
  expect(await takeLineMarks(page), 'the line under the name writes the new line in').toEqual([
    { mode: 'swap', text: THIRD, inRow: false, animations: 1 },
  ])
  await expect(header.locator('[data-line-was]')).toHaveCount(0)
  await expectFitsPhone(page, 'the agent header after its line changed')

  await page.goto('/#agents')
  await expect(inRow).toHaveText(THIRD)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await updateAgent(id, 'status_line', FOURTH)
  await expect(inRow).toHaveText(FOURTH, { timeout: 15_000 })
  expect(await takeLineMarks(page), 'less motion marks nothing').toEqual([])
  expect(await lineAnimations(page), 'less motion runs nothing').toBe(0)
})
