import { expect, test, unique } from './support/fixtures.js'
import {
  lineAnimations,
  runningAgent,
  stepRetyping,
  takeLineFrames,
  textsOf,
  updateAgent,
  watchLineFrames,
} from './support/line-motion.js'
import { expectFitsPhone } from './support/phone-layout.js'

const FIRST = 'Checking the unit tests'
const SECOND = 'Checking the linter'
const THIRD = 'Checking the build'
const FOURTH = 'Tag the release'

test('on a phone an agent line is retyped on its row and under its name, and never on load', async ({ page }) => {
  const title = unique('Phone line motion')
  const id = await runningAgent(title, FIRST)
  await watchLineFrames(page)
  await page.clock.install()
  await page.goto('/#agents')
  const row = page.getByRole('main').locator(`[data-task-id="${id}"]`)
  const inRow = row.getByTestId('status-line')
  await expect(inRow).toHaveText(FIRST)
  await updateAgent(id, 'title', `${title} renamed`)
  await expect(row.locator('[data-row-title]')).toHaveText(`${title} renamed`, { timeout: 15_000 })
  expect(await takeLineFrames(page), 'nothing moves on first load or on the same line').toEqual([])
  const rowHeight = Math.round((await row.boundingBox())?.height ?? 0)

  // Agents other specs left can push the row past the list's edge, where a line does not move.
  await row.scrollIntoViewIfNeeded()
  await updateAgent(id, 'status_line', SECOND)
  await stepRetyping(page, 1)
  await expect(inRow).toHaveText(SECOND)
  await expect(row.locator('[data-line-typing]')).toHaveCount(0)
  const frames = await takeLineFrames(page)
  const texts = textsOf(frames, true)
  expect(texts, 'the row erases back to the shared start, then types').toContain('Checking the ')
  expect(
    texts.every((text) => text.startsWith('Checking the ')),
    'only the end is erased',
  ).toBe(true)
  expect(new Set(frames.map((frame) => Math.round(frame.rowHeight ?? 0))), 'the row never moves').toEqual(
    new Set([rowHeight]),
  )
  await expectFitsPhone(page, 'the agent list after a line changed')

  await page.goto(`/#agents/${id}`)
  const header = page.getByTestId('agent-header')
  await expect(header).toContainText(SECOND)
  expect(await takeLineFrames(page), 'opening the agent moves nothing').toEqual([])
  await updateAgent(id, 'status_line', THIRD)
  await stepRetyping(page, 1)
  await expect(header).toContainText(THIRD)
  await expect(header.locator('[data-line-typing]')).toHaveCount(0)
  const under = textsOf(await takeLineFrames(page), false)
  expect(under, 'the line under the name is retyped from the shared start').toContain('Checking the ')
  await expectFitsPhone(page, 'the agent header after its line changed')

  await page.goto('/#agents')
  await expect(inRow).toHaveText(THIRD)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await updateAgent(id, 'status_line', FOURTH)
  await expect(inRow).toHaveText(FOURTH, { timeout: 15_000 })
  expect(await takeLineFrames(page), 'less motion swaps at once').toEqual([])
  expect(await lineAnimations(page), 'less motion runs nothing').toBe(0)
})
