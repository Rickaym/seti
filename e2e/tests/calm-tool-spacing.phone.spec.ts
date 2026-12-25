import {
  CALM_SPACING,
  edgesOf,
  gapBetween,
  gapsAlong,
  proseOf as prose,
  seedCalmSpacing,
  spacingTranscript as transcript,
  toolCard,
  toolLine,
} from './support/calm-spacing.js'
import { expect, test, unique } from './support/fixtures.js'
import { foldsSettled } from './support/fold-motion.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('tool lines on a phone touch each other yet stay a finger tall', async ({ page }) => {
  const id = await seedCalmSpacing(unique('Phone tool spacing'))
  await page.goto(`/#agents/${id}`)
  await expect(prose(page, CALM_SPACING.last)).toBeVisible()
  const gap = await gapBetween(prose(page, CALM_SPACING.first), toolLine(page, 'Read src/routes/orders.ts'))
  expect(gap).toBeGreaterThanOrEqual(4)
  expect(gap).toBeLessThanOrEqual(10)

  const group = transcript(page).getByTestId('tool-group').first()
  await group.locator(':scope > button').tap()
  await foldsSettled(page)
  const lines = await group.locator('summary').all()
  expect(lines).toHaveLength(6)
  for (const room of await gapsAlong([group.locator(':scope > button'), ...lines])) {
    expect(room).toBeLessThanOrEqual(1)
  }
  for (const line of lines) {
    await expectTouchTarget(line, 'a tool line')
  }

  await toolLine(page, 'Read src/routes/orders.ts').tap()
  const card = toolCard(page, 'Read src/routes/orders.ts')
  await expect(card).toBeVisible()
  await foldsSettled(page)
  const inner = await edgesOf(card.locator(':scope > *').first())
  const column = await edgesOf(prose(page, CALM_SPACING.second))
  expect(Math.abs(inner.left - column.left)).toBeLessThanOrEqual(1)
  await expectFitsPhone(page, 'the opened tool line')
})
