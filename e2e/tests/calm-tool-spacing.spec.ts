import type { Page } from '@playwright/test'
import {
  CALM_SPACING,
  edgesOf,
  gapBetween,
  gapsAlong,
  proseOf as prose,
  seedCalmRunning,
  seedCalmSpacing,
  spacingTranscript as transcript,
  toolCard,
  toolLine,
} from './support/calm-spacing.js'
import { expect, test, unique } from './support/fixtures.js'
import { foldsSettled } from './support/fold-motion.js'

const group = (page: Page, n: number) => transcript(page).getByTestId('tool-group').nth(n)

async function openSpacing(page: Page): Promise<void> {
  const id = await seedCalmSpacing(unique('Tool spacing'))
  await page.goto(`/#agents/${id}`)
  await expect(prose(page, CALM_SPACING.last)).toBeVisible()
}

test('tool lines sit close to the prose and touch each other, while turns keep their room', async ({ page }) => {
  await openSpacing(page)
  const near = [
    await gapBetween(prose(page, CALM_SPACING.first), toolLine(page, 'Read src/routes/orders.ts')),
    await gapBetween(toolLine(page, 'Read src/routes/orders.ts'), prose(page, CALM_SPACING.second)),
    await gapBetween(prose(page, CALM_SPACING.second), group(page, 0)),
    await gapBetween(group(page, 1), transcript(page).getByTestId('subtask-card')),
    await gapBetween(transcript(page).getByTestId('subtask-card'), prose(page, CALM_SPACING.fourth)),
  ]
  for (const gap of near) {
    expect(gap).toBeGreaterThanOrEqual(4)
    expect(gap).toBeLessThanOrEqual(10)
  }
  const end = transcript(page).getByTestId('turn-edits')
  await expect(end).not.toContainText('Turn done')
  const turn = await gapBetween(end, transcript(page).getByText(CALM_SPACING.next))
  expect(turn).toBeGreaterThanOrEqual(Math.max(...near) + 6)

  await group(page, 0).locator(':scope > button').click()
  await foldsSettled(page)
  const lines = await group(page, 0).locator('summary').all()
  expect(lines).toHaveLength(6)
  const rows = [group(page, 0).locator(':scope > button'), ...lines]
  for (const gap of await gapsAlong(rows)) {
    expect(gap).toBeLessThanOrEqual(1)
  }
  for (const row of rows) {
    const { top, bottom } = await edgesOf(row)
    expect(bottom - top).toBeLessThanOrEqual(30)
  }
})

test('an opened tool line shows its card right under the row, inset like the mock', async ({ page }) => {
  await openSpacing(page)
  await toolLine(page, 'Read src/routes/orders.ts').click()
  const card = toolCard(page, 'Read src/routes/orders.ts')
  await expect(card).toBeVisible()
  await foldsSettled(page)
  expect(await gapBetween(toolLine(page, 'Read src/routes/orders.ts'), card)).toBeLessThanOrEqual(1)
  const box = await edgesOf(card)
  const inner = await edgesOf(card.locator(':scope > *').first())
  expect(inner.top - box.top).toBeLessThanOrEqual(6)
  const column = await edgesOf(prose(page, CALM_SPACING.second))
  expect(inner.left - column.left).toBeGreaterThanOrEqual(20)
  expect(inner.left - column.left).toBeLessThanOrEqual(28)
  expect(Math.abs(box.right - column.right)).toBeLessThanOrEqual(2)
  expect(await gapBetween(card, prose(page, CALM_SPACING.second))).toBeLessThanOrEqual(20)

  await group(page, 1).locator(':scope > button').click()
  await toolLine(page, 'Edited src/db/orders.ts').click()
  await expect(toolCard(page, 'Edited src/db/orders.ts').getByTestId('edit-diff')).toBeVisible()
  await foldsSettled(page)
  const edited = toolCard(page, 'Edited src/db/orders.ts')
  expect(await gapBetween(toolLine(page, 'Edited src/db/orders.ts'), edited)).toBeLessThanOrEqual(1)
  expect(await gapBetween(edited, toolLine(page, `Ran ${CALM_SPACING.failedCommand}`))).toBeLessThanOrEqual(10)
})

test('a running tool line keeps the same close rhythm', async ({ page }) => {
  const id = await seedCalmRunning(unique('Tool spacing running'))
  await page.goto(`/#agents/${id}`)
  const live = toolLine(page, `Running ${CALM_SPACING.running}`)
  await expect(live.getByTestId('tool-running')).toBeVisible()
  const gap = await gapBetween(prose(page, CALM_SPACING.third), live)
  expect(gap).toBeGreaterThanOrEqual(4)
  expect(gap).toBeLessThanOrEqual(10)
})
