import type { Page } from '@playwright/test'
import { expect, test, unique } from './support/fixtures.js'
import {
  lineAnimations,
  runningAgent,
  stepRetyping,
  takeLineFrames,
  textsOf,
  updateAgent,
  watchLineFrames,
  type LineFrame,
} from './support/line-motion.js'

const FIRST = 'Checking the unit tests'
const SECOND = 'Checking the linter'
const SHARED = 'Checking the '
const THIRD = 'Wait for the release checks'

const rowTitle = (page: Page, id: string) => page.locator(`[data-task-id="${id}"] [data-row-title]`)

/** Renames the agent and waits for the row to show it, so a poll with the same line came back. */
async function pollOnce(page: Page, id: string, title: string): Promise<void> {
  await updateAgent(id, 'title', title)
  await expect(rowTitle(page, id)).toHaveText(title, { timeout: 15_000 })
}

/** A retyped line kept its shared start, showed shorter text on the way, and never moved. */
function expectRetyped(frames: readonly LineFrame[], inRow: boolean, height: number, rowHeight: number | null) {
  const texts = textsOf(frames, inRow)
  expect(texts.length, 'the line showed steps on the way').toBeGreaterThan(2)
  expect(
    texts.every((text) => text.startsWith(SHARED)),
    'only the differing end is erased',
  ).toBe(true)
  expect(texts, 'it erases back to where the lines differ').toContain(SHARED)
  expect(SECOND.startsWith(texts.at(-1) ?? 'none'), 'it types toward the new line').toBe(true)
  const own = frames.filter((frame) => (frame.task !== null) === inRow)
  expect(
    own.every((frame) => frame.caret),
    'a caret runs behind the text',
  ).toBe(true)
  expect(new Set(own.map((frame) => Math.round(frame.height))), 'the line keeps its height').toEqual(
    new Set([Math.round(height)]),
  )
  if (rowHeight !== null) {
    expect(new Set(own.map((frame) => Math.round(frame.rowHeight ?? 0))), 'the row keeps its height').toEqual(
      new Set([Math.round(rowHeight)]),
    )
  }
}

test('a changed agent line is erased to where it differs and typed again, and stays still on load', async ({
  page,
}) => {
  const title = unique('Line motion')
  const id = await runningAgent(title, FIRST)
  await watchLineFrames(page)
  await page.clock.install()
  await page.goto(`/#agents/${id}`)
  const row = page.locator(`[data-task-id="${id}"]`)
  const inRow = row.getByTestId('status-line')
  const inHeader = page.locator('[data-testid="status-line"]:not([data-task-id] *)')
  await expect(inRow).toHaveText(FIRST)
  await expect(inHeader).toHaveText(FIRST)
  await expect(inRow).toHaveAttribute('aria-live', 'polite')
  await pollOnce(page, id, `${title} renamed`)
  expect(await takeLineFrames(page), 'nothing moves on first load or on the same line').toEqual([])
  const lineHeight = (await inRow.locator('xpath=../..').boundingBox())?.height ?? 0
  const headerHeight = (await inHeader.locator('xpath=../..').boundingBox())?.height ?? 0
  const rowHeight = (await row.boundingBox())?.height ?? 0

  // Agents other specs left can push the row past the list's edge, where a line does not move.
  await row.scrollIntoViewIfNeeded()
  await updateAgent(id, 'status_line', SECOND)
  await stepRetyping(page, 2)
  await expect(inRow).toHaveText(SECOND)
  await expect(page.locator('[data-line-typing]')).toHaveCount(0)
  await expect(page.locator('[data-line-caret]')).toHaveCount(0)
  await expect(inHeader).toHaveText(SECOND)
  await expect(inRow).not.toHaveAttribute('data-changing')
  const frames = await takeLineFrames(page)
  expectRetyped(frames, true, lineHeight, rowHeight)
  expectRetyped(frames, false, headerHeight, null)

  await page.goto('/#home')
  await expect(inHeader).toHaveCount(0)
  await page.goto(`/#agents/${id}`)
  await expect(inRow).toHaveText(SECOND)
  await pollOnce(page, id, `${title} back`)
  expect(await takeLineFrames(page), 'nothing moves after leaving and coming back').toEqual([])

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await updateAgent(id, 'status_line', THIRD)
  await expect(inRow).toHaveText(THIRD, { timeout: 15_000 })
  await expect(inHeader).toHaveText(THIRD)
  expect(await takeLineFrames(page), 'less motion swaps at once').toEqual([])
  expect(await lineAnimations(page), 'less motion runs nothing').toBe(0)
})
