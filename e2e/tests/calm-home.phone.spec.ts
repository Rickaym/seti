import type { Page } from '@playwright/test'
import { seedCalmAgents } from './support/calm-agents.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { seedShipped } from './support/home.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const strip = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Needs you' })

test('a phone reads Calm Home as today: strip, graph, then metrics, nothing sideways', async ({ page }) => {
  const shipped = await seedShipped('Calm phone home')
  await seedCalmAgents()
  await page.goto('/#home')
  const count = strip(page).getByRole('button', { name: /need you$/ })
  await expect(count.locator('[data-glyph="blocked"]')).toHaveCSS('color', await tokenColour(page, '--attention'))
  const chip = strip(page).getByRole('button').nth(1)
  await expect(chip).toHaveCSS('border-top-left-radius', '10px')
  expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43)

  const graph = page.getByTestId('home-graph')
  const metrics = page.getByRole('complementary', { name: 'Metrics' })
  await expect(graph).toBeVisible()
  const toolbar = page.getByRole('toolbar', { name: 'Graph' })
  for (const name of ['Show', 'Fit']) {
    await expect(toolbar.getByRole('button', { name })).toBeVisible()
  }
  const row = metrics.getByRole('button', { name: new RegExp(shipped.title) })
  await row.scrollIntoViewIfNeeded()
  const [graphBox, rowBox] = [await graph.boundingBox(), await row.boundingBox()]
  expect(rowBox?.y ?? 0).toBeGreaterThan(graphBox?.y ?? 0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await row.click()
  await expect(page).toHaveURL(new RegExp(`#agents/${shipped.id}$`))
})

test('turned sideways with many waiting, Home scrolls to the whole strip, the graph and the metrics', async ({
  page,
}) => {
  for (let seeded = 0; seeded < 3; seeded++) {
    await seedCalmAgents()
  }
  const size = page.viewportSize() ?? { width: 412, height: 839 }
  await page.setViewportSize({ width: size.height, height: size.width })
  await page.goto('/#home')
  const more = strip(page).getByRole('button', { name: /^and \d+ more$/ })
  const metrics = page.getByRole('complementary', { name: 'Metrics' })
  for (const part of [more, page.getByTestId('home-graph'), metrics.getByRole('heading', { name: 'Shipped' })]) {
    await part.scrollIntoViewIfNeeded()
    await expect(part).toBeInViewport()
  }
})
