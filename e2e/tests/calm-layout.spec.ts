import type { Page } from '@playwright/test'
import { facesLoaded, fontOf, LAYOUT_KEY, startCalm, tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'

const html = (page: Page) => page.locator('html')
const calmSwitch = (page: Page) => page.getByRole('main').getByRole('switch', { name: 'Calm layout' })
const guide = (page: Page) => page.getByRole('dialog', { name: 'Shortcuts' })

async function runPalette(page: Page, command: string): Promise<void> {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill(`>${command}`)
  await expect(palette.getByRole('option', { name: new RegExp(command) }).first()).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.keyboard.press('Enter')
  await expect(palette).toBeHidden()
}

const storedLayout = async (page: Page) => page.evaluate((key) => localStorage.getItem(key), LAYOUT_KEY)

test('the Calm layout is on with no choice made, brings its palette and type, and a choice stays', async ({
  page,
  baseURL,
}) => {
  const elsewhere: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith(baseURL ?? '') && !request.url().startsWith('data:')) {
      elsewhere.push(request.url())
    }
  })
  await page.goto('/#settings/general')
  expect(await storedLayout(page)).toBeNull()
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
  await expect(calmSwitch(page)).toHaveAttribute('aria-checked', 'true')
  expect(await fontOf(html(page))).toMatch(/^"Instrument Sans Variable"/)
  expect(await facesLoaded(page, 'Instrument Sans Variable')).toBeGreaterThan(0)
  const primary = await tokenColour(page, '--primary')
  const foreground = await tokenColour(page, '--foreground')
  expect(primary).toBe(foreground)
  expect(await tokenColour(page, '--running')).toBe(foreground)
  expect(await tokenColour(page, '--ring')).toBe(foreground)
  expect(await tokenColour(page, '--attention')).not.toBe(foreground)
  await page.keyboard.press('Control+Slash')
  await expect(guide(page)).toBeVisible()
  expect(await facesLoaded(page, 'Source Serif 4 Variable')).toBeGreaterThan(0)
  const running = guide(page).getByRole('region', { name: 'Agent status' }).locator('[data-status-light]').first()
  await expect(running).toHaveCSS('color', await tokenColour(page, '--running'))
  await page.keyboard.press('Escape')

  await runPalette(page, 'Calm layout')
  await expect(html(page)).not.toHaveAttribute('data-layout')
  await expect(calmSwitch(page)).toHaveAttribute('aria-checked', 'false')
  expect(await fontOf(html(page))).toMatch(/^"JetBrains Mono Variable"/)
  const classicPrimary = await tokenColour(page, '--primary')
  expect(classicPrimary).not.toBe(primary)
  expect(await tokenColour(page, '--attention')).toBe(classicPrimary)
  await page.reload()
  await expect(html(page)).not.toHaveAttribute('data-layout')
  expect(await storedLayout(page)).toBe('classic')

  await calmSwitch(page).click()
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
  await page.reload()
  await expect(calmSwitch(page)).toHaveAttribute('aria-checked', 'true')
  expect(await storedLayout(page)).toBe('calm')
  expect(elsewhere).toEqual([])
})

test('the current section reads in the selection colour in Calm and in the primary one in classic', async ({
  page,
}) => {
  await page.goto('/#settings/general')
  const current = page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('button', { name: 'Settings', exact: true })
  await expect(current).toHaveAttribute('aria-current', 'page')
  await expect(current).toHaveCSS('background-color', await tokenColour(page, '--primary'))

  await startCalm(page)
  await page.reload()
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
  const tool = page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Settings', exact: true })
  await expect(tool).toHaveAttribute('aria-current', 'page')
  await expect(tool).toHaveCSS('background-color', await tokenColour(page, '--accent'))
  await expect(tool).toHaveCSS('color', await tokenColour(page, '--accent-foreground'))
})
