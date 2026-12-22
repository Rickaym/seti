import type { Page } from '@playwright/test'
import { awayState, awayTool, clearAway } from './support/away.js'
import { expect, test } from './support/fixtures.js'
import { railToolsButton, railToolsMenu, sidebar, statusBar } from './support/frame.js'
import { planAccount, servePlan, showDreams } from './support/sidebar-tools.js'

test.use({ ownSeti: 'sidebar-tools' })

test.afterEach(async ({ request }) => {
  await request.put('/api/notifications/away', { data: { on: true, hours: null, mode: 'hold' } })
  await clearAway(request)
})

const tools = (page: Page) =>
  sidebar(page).or(railToolsMenu(page)).getByRole('navigation', { name: 'Tools' }).filter({ visible: true })
const toolNames = async (page: Page) =>
  tools(page)
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))
const hashOf = (page: Page) => new URL(page.url()).hash
const hint = (page: Page) => page.getByRole('tooltip')

/** Opens the palette from the sidebar's Search and picks the place that starts with `name`. */
async function goTo(page: Page, name: string, timeout = 10_000): Promise<void> {
  await sidebar(page).getByRole('button', { name: 'Search', exact: true }).click()
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill(name)
  await palette
    .getByRole('option', { name: new RegExp(`^${name}`) })
    .first()
    .click({ timeout })
}

test('the tools hold Away, leave Dreams to the palette and have no Terminal, in the row and the rail', async ({
  page,
}) => {
  await showDreams(page)
  const shown = page.waitForResponse('**/api/mods/dreaming/shown')
  await page.goto('/#home')
  await shown
  await expect(async () => {
    await page.keyboard.press('Escape')
    await goTo(page, 'Dreams', 2000)
  }).toPass()
  await expect.poll(() => hashOf(page)).toBe('#dreaming.dreams')
  for (const shape of ['open', 'rail']) {
    await expect(sidebar(page)).toHaveAttribute('data-shape', shape)
    if (shape === 'rail') {
      await railToolsButton(page).click()
      await expect(railToolsMenu(page)).toBeVisible()
    }
    const names = await toolNames(page)
    expect(names[0], shape).toBe('Away')
    expect(names, shape).not.toContain('Dreams')
    expect(names, shape).not.toContain('Terminal')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+b')
  }
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'open')

  await page.goto('/#settings/mods/dreaming')
  await page.getByRole('main').getByRole('button', { name: 'Open Dreams' }).click()
  await expect.poll(() => hashOf(page)).toBe('#dreaming.dreams')
})

test('Away turns on with one click in the mode and length used last, and off with the next', async ({
  page,
  request,
}) => {
  await page.goto('/#home')
  const away = await awayTool(page)
  await expect(away).toHaveAttribute('aria-pressed', 'false')
  await away.hover()
  await expect(hint(page)).toHaveText(
    'Away: off; click to turn on in Hold until you turn it off. Change the mode in Status',
  )

  await away.click()
  await expect(away).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await awayState(request)).toMatchObject({ on: true, mode: 'hold', until: null, hours: null })
  await expect(away).toHaveClass(/bg-attention/)
  await expect(statusBar(page).getByRole('button', { name: /^Away/ })).toHaveCount(0)
  await page.mouse.move(720, 10)
  await away.hover()
  await expect(hint(page)).toHaveText('Away in Hold, no end time; click to turn off')

  await away.click()
  await expect(away).toHaveAttribute('aria-pressed', 'false')
  expect((await awayState(request)).on).toBe(false)

  await request.put('/api/notifications/away', { data: { on: true, hours: 2, mode: 'flow' } })
  await request.put('/api/notifications/away', { data: { on: false } })
  await page.reload()
  await page.mouse.move(720, 10)
  await away.hover()
  await expect(hint(page)).toContainText('click to turn on in Flow for 2 hours, which allows every request')
  await away.click()
  await expect(away).toHaveAttribute('aria-pressed', 'true')
  const on = await awayState(request)
  expect(on).toMatchObject({ on: true, mode: 'flow', hours: 2 })
  expect(Date.parse(on.until ?? '') - Date.parse(on.since ?? '')).toBe(2 * 3_600_000)
  await page.mouse.move(720, 10)
  await away.hover()
  await expect(hint(page)).toHaveText(/^Away in Flow until \d\d:\d\d [AP]M; click to turn off$/)

  await page.keyboard.press('Control+b')
  await expect(railToolsButton(page)).toHaveAccessibleName('Tools, Away on')
  await expect(railToolsButton(page).locator('[data-slot="away-mark"]')).toBeVisible()
  const railAway = await awayTool(page)
  await expect(railAway).toHaveAttribute('aria-pressed', 'true')
  await railAway.click()
  await expect(railToolsMenu(page)).toHaveCount(0)
  await expect.poll(async () => (await awayState(request)).on).toBe(false)
  await expect(railToolsButton(page)).toHaveAccessibleName('Tools')
  await expect(railToolsButton(page).locator('[data-slot="away-mark"]')).toHaveCount(0)
  await page.keyboard.press('Control+b')
})

test('the usage row reads the plan window, its reset and the week at a fixed height', async ({ page }) => {
  await servePlan(page, planAccount(62, 20))
  await page.goto('/#home')
  const row = statusBar(page).locator('[data-slot="usage-row"]')
  const button = row.getByRole('button', { name: /^Plan usage/ })
  await expect(button).toHaveAccessibleName(/^Plan usage: 5-hour 62%, resets \d\d:\d\d [AP]M; weekly 20%$/)
  await expect(row).toContainText('5-hour 62%')
  await expect(row).toContainText(/resets \d\d:\d\d [AP]M/)
  await expect(row).toContainText('Weekly 20%')
  await expect(row.getByTestId('usage-row-bar')).toHaveAttribute('data-percent', '62')
  await expect(row.getByTestId('usage-row-bar')).toHaveAttribute('data-level', 'normal')
  await expect(row.getByTestId('usage-row-weekly')).toHaveAttribute('data-percent', '20')
  const height = (await button.boundingBox())?.height
  expect(height).toBe(40)

  for (const [used, level] of [
    [85, 'warning'],
    [100, 'danger'],
  ] as const) {
    await servePlan(page, planAccount(used, 20))
    await page.reload()
    await expect(row.getByTestId('usage-row-bar')).toHaveAttribute('data-level', level)
    expect((await button.boundingBox())?.height, `${String(used)}%`).toBe(height)
  }

  await page.keyboard.press('Control+b')
  await expect(sidebar(page).locator('[data-slot="usage-row"]')).toHaveCount(0)
  await railToolsButton(page).click()
  const railRow = railToolsMenu(page).locator('[data-slot="usage-row"]')
  await expect(railRow.getByTestId('usage-row-bar')).toHaveAttribute('data-percent', '100')
  await expect(railRow.getByRole('button')).toHaveAccessibleName(/^Plan usage: 5-hour 100%/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+b')
})
