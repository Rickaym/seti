import type { Page } from '@playwright/test'
import { seedCalmAgents } from './support/calm-agents.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { graphFilter, seedShipped } from './support/home.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const strip = (page: Page) => main(page).getByRole('region', { name: 'Needs you' })
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Graph' })
const metrics = (page: Page) => page.getByRole('complementary', { name: 'Metrics' })

test('Calm Home marks needs-you with the diamond, keeps the graph, metrics and board', async ({ page }) => {
  const shipped = await seedShipped('Calm home')
  await seedCalmAgents()
  await page.goto('/#home')
  await expect(main(page).getByRole('heading', { name: 'Home' })).toBeVisible()

  const count = strip(page).getByRole('button', { name: /need you$/ })
  await expect(count.locator('[data-glyph="blocked"]')).toHaveCSS('color', await tokenColour(page, '--attention'))
  await expect(strip(page).locator('svg.lucide-circle-alert')).toHaveCount(0)
  const chip = strip(page).getByRole('button').nth(1)
  await expect(chip).toHaveCSS('border-top-left-radius', '10px')
  await expect(chip.locator('[data-status-light] [data-planet]')).toBeVisible()
  await expect(strip(page)).toHaveCSS('background-color', await tokenColour(page, '--background'))

  for (const name of ['Show', 'Fit']) {
    await expect(toolbar(page).getByRole('button', { name })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
  const tools = await graphFilter(page, 'Tools')
  await expect(tools).toHaveAttribute('aria-checked', 'true')
  await tools.click()
  await expect(tools).toHaveAttribute('aria-checked', 'false')
  await tools.click()
  await expect(tools).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')

  await expect(page.getByTestId('home-graph')).toBeVisible()
  await expect(metrics(page).getByRole('heading', { name: 'Shipped' })).toBeVisible()
  const row = metrics(page).getByRole('button', { name: new RegExp(shipped.title) })
  await expect(row.locator('[data-planet]')).toBeVisible()
  await row.click()
  await expect(page).toHaveURL(new RegExp(`#agents/${shipped.id}$`))
})
