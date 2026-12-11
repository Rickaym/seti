import type { Page } from '@playwright/test'
import { seedCalmAgents } from './support/calm-agents.js'
import { startCalm, tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { seedShipped } from './support/home.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const strip = (page: Page) => main(page).getByRole('region', { name: 'Needs you' })
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Graph' })
const metrics = (page: Page) => page.getByRole('complementary', { name: 'Metrics' })

test('with the Calm layout off Home keeps its alert, stripes and outlined toggles', async ({ page }) => {
  await seedCalmAgents()
  await page.goto('/#home')
  await expect(strip(page).getByRole('button', { name: /need you$/ })).toBeVisible()
  await expect(strip(page).locator('svg.lucide-circle-alert')).toHaveCount(1)
  await expect(strip(page).locator('[data-glyph]')).toHaveCount(0)
  await expect(strip(page).locator('.agent-stripe').first()).toBeVisible()
  const tools = toolbar(page).getByRole('button', { name: 'Tools' })
  await expect(tools).toHaveAttribute('aria-pressed', 'true')
  await expect(tools).toHaveCSS('border-top-left-radius', '0px')
  await expect(tools).toHaveCSS('border-top-color', await tokenColour(page, '--primary'))
})

test('Calm Home marks needs-you with the diamond, keeps the graph, metrics and board', async ({ page }) => {
  const shipped = await seedShipped('Calm home')
  await seedCalmAgents()
  await startCalm(page)
  await page.goto('/#home')
  await expect(main(page).getByRole('heading', { name: 'Home' })).toBeVisible()

  const count = strip(page).getByRole('button', { name: /need you$/ })
  await expect(count.locator('[data-glyph="blocked"]')).toHaveCSS('color', await tokenColour(page, '--attention'))
  await expect(strip(page).locator('svg.lucide-circle-alert')).toHaveCount(0)
  const chip = strip(page).getByRole('button').nth(1)
  await expect(chip).toHaveCSS('border-top-left-radius', '10px')
  await expect(chip.locator('[data-status-light] [data-glyph]')).toBeVisible()
  await expect(strip(page)).toHaveCSS('background-color', await tokenColour(page, '--background'))

  const tools = toolbar(page).getByRole('button', { name: 'Tools' })
  await expect(tools).toHaveAttribute('aria-pressed', 'true')
  await expect(tools).toHaveCSS('background-color', await tokenColour(page, '--accent'))
  await expect(tools).toHaveCSS('color', await tokenColour(page, '--foreground'))
  const archived = toolbar(page).getByRole('button', { name: 'Archived' })
  await expect(archived).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await tools.click()
  await expect(tools).toHaveAttribute('aria-pressed', 'false')
  await tools.click()
  await expect(toolbar(page).getByRole('button', { name: 'Fit' })).toBeVisible()

  await expect(page.getByTestId('home-graph')).toBeVisible()
  await expect(metrics(page).getByRole('heading', { name: 'Shipped' })).toBeVisible()
  const row = metrics(page).getByRole('button', { name: new RegExp(shipped.title) })
  await expect(row.locator('[data-glyph]')).toBeVisible()
  await row.click()
  await expect(page).toHaveURL(new RegExp(`#agents/${shipped.id}$`))
})
