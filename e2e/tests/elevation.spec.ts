import type { Locator } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { sidebar } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'

const shadowOf = async (element: Locator) => element.evaluate((el) => getComputedStyle(el).boxShadow)

test.use({ timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('the open agent row and the status card are raised above the flat sidebar', async ({ page, request }) => {
  await richStatusOn(request, true)
  const open = await seedIdleAgent('Raised open agent')
  const other = await seedIdleAgent('Flat other agent')
  await page.goto(`/#agents/${open}`)

  const selected = sidebar(page).locator(`[data-task-id="${open}"] [data-row-nav]`)
  const flat = sidebar(page).locator(`[data-task-id="${other}"] [data-row-nav]`)
  await expect(selected).toHaveAttribute('aria-current', 'true')
  await expect(flat).not.toHaveAttribute('aria-current')
  expect(await shadowOf(flat)).toBe('none')
  const raised = await shadowOf(selected)
  expect(raised).not.toBe('none')
  expect(raised).toContain(await tokenColour(page, '--edge-raised'))
  await expect(selected).toHaveCSS('background-color', await tokenColour(page, '--surface-raised'))

  const card = sidebar(page).locator('[data-slot="sidebar-card"][aria-label="Your status"]')
  await expect(card).toContainText('Platform weekly')
  await expect(card).toHaveCSS('background-color', await tokenColour(page, '--surface-raised'))
  expect(await shadowOf(card)).toBe(raised)
  await expect(card).toHaveCSS('border-top-width', '0px')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(card).toHaveCSS('background-color', await tokenColour(page, '--surface-raised'))
  expect(await tokenColour(page, '--surface-raised')).not.toBe(await tokenColour(page, '--card'))
  expect(await shadowOf(card)).toContain(await tokenColour(page, '--glint-raised'))
})
