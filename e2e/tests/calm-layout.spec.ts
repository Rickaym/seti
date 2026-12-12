import type { Page } from '@playwright/test'
import { facesLoaded, fontOf, tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'

const html = (page: Page) => page.locator('html')
const guide = (page: Page) => page.getByRole('dialog', { name: 'Shortcuts' })

test('Seti draws its palette and type, and forgets a layout choice an older Seti stored', async ({ page, baseURL }) => {
  const elsewhere: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith(baseURL ?? '') && !request.url().startsWith('data:')) {
      elsewhere.push(request.url())
    }
  })
  await page.addInitScript(() => {
    localStorage.setItem('seti.layout', 'classic')
    localStorage.setItem('seti.agents.grid.prefs', '{"listHidden":true}')
  })
  await page.goto('/#settings/general')
  await expect(page.getByRole('main').getByRole('heading', { name: 'General' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Calm layout' })).toHaveCount(0)
  await expect(html(page)).not.toHaveAttribute('data-layout')
  const stored = await page.evaluate(() => [
    localStorage.getItem('seti.layout'),
    localStorage.getItem('seti.agents.grid.prefs'),
  ])
  expect(stored).toEqual([null, null])
  expect(await fontOf(html(page))).toMatch(/^"Instrument Sans Variable"/)
  expect(await facesLoaded(page, 'Instrument Sans Variable')).toBeGreaterThan(0)
  const foreground = await tokenColour(page, '--foreground')
  expect(await tokenColour(page, '--primary')).toBe(foreground)
  expect(await tokenColour(page, '--running')).toBe(foreground)
  expect(await tokenColour(page, '--ring')).toBe(foreground)
  expect(await tokenColour(page, '--attention')).not.toBe(foreground)

  await page.keyboard.press('Control+Slash')
  await expect(guide(page)).toBeVisible()
  expect(await facesLoaded(page, 'Source Serif 4 Variable')).toBeGreaterThan(0)
  const running = guide(page).getByRole('region', { name: 'Agent status' }).locator('[data-status-light]').first()
  await expect(running).toHaveCSS('color', await tokenColour(page, '--running'))
  await page.keyboard.press('Escape')

  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('>Calm layout')
  await expect(palette.getByRole('option', { name: /Calm layout/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(elsewhere).toEqual([])
})
