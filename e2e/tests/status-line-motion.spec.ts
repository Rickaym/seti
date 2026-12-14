import type { Page } from '@playwright/test'
import { expect, test, unique } from './support/fixtures.js'
import { lineAnimations, runningAgent, takeLineMarks, updateAgent, watchLineMarks } from './support/line-motion.js'

const FIRST = 'Review the PR and line up the hotfix pick'
const SECOND = 'Cherry-pick the hotfix onto main'
const THIRD = 'Wait for the release checks'

const rowTitle = (page: Page, id: string) => page.locator(`[data-task-id="${id}"] [data-row-title]`)

/** Renames the agent and waits for the row to show it, so a poll with the same line came back. */
async function pollOnce(page: Page, id: string, title: string): Promise<void> {
  await updateAgent(id, 'title', title)
  await expect(rowTitle(page, id)).toHaveText(title, { timeout: 15_000 })
}

test('an agent line is written in when it changes, and stays still on load, on return and with less motion', async ({
  page,
}) => {
  const title = unique('Line motion')
  const id = await runningAgent(title, FIRST)
  await watchLineMarks(page)
  await page.goto(`/#agents/${id}`)
  const inRow = page.locator(`[data-task-id="${id}"]`).getByTestId('status-line')
  const inHeader = page.locator('[data-testid="status-line"]:not([data-task-id] *)')
  await expect(inRow).toHaveText(FIRST)
  await expect(inHeader).toHaveText(FIRST)
  await pollOnce(page, id, `${title} renamed`)
  expect(await takeLineMarks(page), 'nothing moves on first load or on the same line').toEqual([])

  await updateAgent(id, 'status_line', SECOND)
  await expect(inRow).toHaveText(SECOND, { timeout: 15_000 })
  await expect(inHeader).toHaveText(SECOND)
  const marks = await takeLineMarks(page)
  expect(marks, 'the row and the header write the new line in, its text already whole').toEqual(
    expect.arrayContaining([
      { mode: 'swap', text: SECOND, inRow: true, animations: 1 },
      { mode: 'swap', text: SECOND, inRow: false, animations: 1 },
    ]),
  )
  await expect(inRow).not.toHaveAttribute('data-changing')
  await expect(page.locator('[data-line-was]')).toHaveCount(0)
  expect(await lineAnimations(page)).toBe(0)

  await page.goto('/#home')
  await expect(inHeader).toHaveCount(0)
  await page.goto(`/#agents/${id}`)
  await expect(inRow).toHaveText(SECOND)
  await pollOnce(page, id, `${title} back`)
  expect(await takeLineMarks(page), 'nothing moves after leaving and coming back').toEqual([])

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await updateAgent(id, 'status_line', THIRD)
  await expect(inRow).toHaveText(THIRD, { timeout: 15_000 })
  await expect(inHeader).toHaveText(THIRD)
  expect(await takeLineMarks(page), 'less motion marks nothing').toEqual([])
  expect(await lineAnimations(page), 'less motion runs nothing').toBe(0)
})
