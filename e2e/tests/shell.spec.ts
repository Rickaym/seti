import type { Page } from '@playwright/test'
import { readyEaHealth } from './support/calm-ea.js'
import { expect, test } from './support/fixtures.js'
import {
  agentsHeading,
  eaRow,
  healthSheet,
  openStatus,
  sectionButton,
  sectionHeading,
  sectionNav,
  statusBar,
  viewGroup,
} from './support/frame.js'

const SECTIONS = [
  { label: 'Home', hash: '#home' },
  { label: 'Requests', hash: '#requests' },
  { label: 'EA', hash: '#ea' },
  { label: 'Context', hash: '#context' },
  { label: 'Settings', hash: '#settings' },
] as const

/** The EA chip's button, whose name also carries the EA's state, such as "EA, ready". */
const eaButton = (page: Page) => eaRow(page).getByRole('button', { name: /^EA/ })

const opener = (page: Page, label: string) =>
  label === 'EA' ? eaButton(page) : sectionButton(page, label, { exact: true })

test('sidebar navigates to every section', async ({ page }) => {
  await readyEaHealth(page)
  await page.goto('/')
  for (const section of SECTIONS) {
    await opener(page, section.label).click()
    await expect(page).toHaveURL(new RegExp(`${section.hash}$`))
    await expect(sectionHeading(page, section.label)).toBeVisible()
  }
})

test('Alt with a section digit opens it, each opener names its chord, and bare digits do not', async ({ page }) => {
  await page.goto('/#agents')
  const chords = { Home: 'Alt+2', EA: 'Alt+1', Context: 'Alt+4', Settings: 'Alt+5' }
  for (const [label, keys] of Object.entries(chords)) {
    await expect(opener(page, label)).toHaveAttribute('aria-keyshortcuts', keys)
  }
  await expect(opener(page, 'Requests')).not.toHaveAttribute('aria-keyshortcuts')
  await expect(sectionNav(page).locator('[aria-keyshortcuts="Alt+3"]')).toHaveCount(0)
  await page.getByRole('main').getByRole('heading').first().click()
  await page.keyboard.press('4')
  await expect(page).toHaveURL(/#agents$/)
  await page.keyboard.press('Alt+6')
  await expect(page).toHaveURL(/#agents$/)
  await page.keyboard.press('Alt+4')
  await expect(page).toHaveURL(/#context$/)
  await page.keyboard.press('Alt+5')
  await expect(page).toHaveURL(/#settings$/)
  await page.keyboard.press('Alt+1')
  await expect(page).toHaveURL(/#ea$/)
  await expect(sectionHeading(page, 'EA')).toBeVisible()
  await page.keyboard.press('Alt+2')
  await expect(page).toHaveURL(/#home$/)
  await expect(sectionHeading(page, 'Home')).toBeVisible()
  await page.keyboard.press('Alt+3')
  await expect(page).toHaveURL(/#agents$/)
  await sectionButton(page, 'Context', { exact: true }).hover()
  await expect(page.getByRole('tooltip')).toHaveText('Context (Alt+4)')
})

test('deep links open the matching section', async ({ page }) => {
  for (const section of SECTIONS) {
    await page.goto(`/${section.hash}`)
    await expect(sectionHeading(page, section.label)).toBeVisible()
  }
  await page.goto('/#agents')
  await expect(agentsHeading(page)).toBeAttached()
})

test('Seti opens on Home, first in the sidebar, and a #home link opens Home', async ({ page }) => {
  await page.goto('/')
  const sections = sectionNav(page).getByRole('button')
  await expect(sections.first()).toHaveAccessibleName('Home')
  await expect(sections.first()).toHaveAttribute('aria-current', 'page')
  await expect(eaButton(page)).toBeVisible()
  await expect(sectionHeading(page, 'Home')).toBeVisible()
  await page.goto('/#agents')
  await page.goto('/#home')
  await expect(page).toHaveURL(/#home$/)
  await expect(sectionHeading(page, 'Home')).toBeVisible()
})

test('old #tasks hashes land on #agents without a history entry', async ({ page }) => {
  await page.goto('/#tasks')
  await expect(page).toHaveURL(/#agents$/)
  await expect(agentsHeading(page)).toBeVisible()

  await page.goto('/#settings')
  await page.evaluate(() => {
    window.location.hash = 'tasks/missing/sub/toolu_missing'
  })
  await expect(page).toHaveURL(/#agents\/missing\/sub\/toolu_missing$/)
  await page.goBack()
  await expect(page).toHaveURL(/#settings$/)
})

test('old #prs links land on Agents without errors, and the rail has no PRs item', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/#prs')
  await expect(page).toHaveURL(/#agents$/)
  await expect(agentsHeading(page)).toBeVisible()
  await page.goto('/#prs/seti-42')
  await expect(page).toHaveURL(/#agents$/)

  await page.goto('/#context')
  await page.evaluate(() => {
    window.location.hash = 'prs/seti-42'
  })
  await expect(page).toHaveURL(/#agents$/)
  await page.goBack()
  await expect(page).toHaveURL(/#context$/)
  await expect(page.getByRole('complementary').getByRole('button', { name: 'Pull requests' })).toHaveCount(0)
  await expect(statusBar(page).getByLabel('Open pull requests')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the Status section shows the work group, and its list the API item', async ({ page }) => {
  await page.goto('/')
  await expect(statusBar(page).getByRole('group', { name: 'Work' })).toBeAttached()
  await expect(statusBar(page).getByRole('group', { name: 'Health' })).toHaveCount(0)
  await openStatus(page)
  await expect(healthSheet(page).getByRole('status', { name: 'API up' })).toBeVisible()
  await expect(healthSheet(page).getByRole('status', { name: 'Permission mode auto' })).toBeVisible()
})

test('the Dark mode switch under Settings, View switches and remembers the dark class', async ({ page }) => {
  await page.goto('/#settings')
  const html = page.locator('html')
  const toggle = viewGroup(page).getByRole('switch', { name: 'Dark mode' })
  await expect(html).toHaveClass(/\blight\b/)
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(html).toHaveClass(/\bdark\b/)
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await page.reload()
  await expect(html).toHaveClass(/\bdark\b/)
  await toggle.click()
  await expect(html).not.toHaveClass(/\bdark\b/)
})
