import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { menuButton, menuItem } from './support/frame.js'
import { hintText, holdDown, openHint } from './support/hint.js'

// The foot of the list is empty only while no other spec's agents fill it.
test.use({ ownSeti: 'hint-touch' })

/** A tap on the empty foot of the agent list, clear of every row and button, to close a hint. */
async function tapOutside(page: Page): Promise<void> {
  const main = page.getByRole('main')
  const box = await main.boundingBox()
  await main.tap({ position: { x: 12, y: (box?.height ?? 24) - 12 } })
}

const selected = async (page: Page) => page.evaluate(() => document.getSelection()?.toString() ?? '')

/** Records whether each context menu the page saw was refused, after the app's own handlers. */
async function watchContextMenus(page: Page): Promise<() => Promise<boolean[]>> {
  await page.evaluate(() => {
    const seen: boolean[] = []
    Object.assign(window, { contextMenus: seen })
    window.addEventListener('contextmenu', (event) => seen.push(event.defaultPrevented))
  })
  return async () => page.evaluate(() => (window as unknown as { contextMenus: boolean[] }).contextMenus)
}

test('a long press on an agent row shows its hint and opens nothing; a tap opens it', async ({ page }) => {
  const id = await seedIdleAgent('Hold to read')
  await page.goto('/#agents')
  const row = page.locator(`[data-task-id="${id}"]`).getByRole('button', { name: 'Hold to read' })
  await holdDown(page, row)
  expect((await hintText(page)).split('\n')).toEqual(expect.arrayContaining(['idle']))
  await expect(page).toHaveURL(/#agents$/)
  expect(await selected(page)).toBe('')
  await page.evaluate(async () => {
    await new Promise((settle) => requestAnimationFrame(() => requestAnimationFrame(settle)))
  })
  await expect(openHint(page), 'the hint stays after the finger lifts').toBeVisible()

  await tapOutside(page)
  await expect(openHint(page)).toBeHidden()
  await row.tap()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
  await expect(openHint(page)).toBeHidden()
})

test('a long press on a menu button explains it without selecting or opening; a tap opens it', async ({ page }) => {
  await page.goto('/#agents')
  const more = page.getByRole('button', { name: 'More list actions' })
  const meaning = 'Filter, archive agents, archived agents and import'
  await expect(more, 'a screen reader hears the hint without the gesture').toHaveAccessibleDescription(meaning)
  expect(await more.evaluate((element) => getComputedStyle(element).userSelect)).toBe('none')
  const menus = await watchContextMenus(page)

  await holdDown(page, more)
  await expect(openHint(page)).toHaveText(meaning)
  await expect(page.getByRole('menu')).toBeHidden()
  expect(await selected(page)).toBe('')
  expect(await menus(), 'no system menu opens').not.toContain(false)

  await tapOutside(page)
  await more.tap()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
})

test('the shortcut guide tells a phone that a long press explains', async ({ page }) => {
  await page.goto('/')
  await menuButton(page).click()
  await menuItem(page, 'Shortcuts').click()
  const touch = page.getByRole('dialog', { name: 'Shortcuts' }).getByRole('region', { name: 'Touch' })
  await expect(touch).toHaveText(/Long press\s*Explains a button, mark or cut-off name/)
})
