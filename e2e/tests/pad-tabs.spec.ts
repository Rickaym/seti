import type { Locator, Page } from '@playwright/test'
import { armed, expect, test, toasts } from './support/fixtures.js'
import { sidebarButton } from './support/frame.js'
import { clearPad, expectSaved, pad, padTabs } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearPad(request)
})

const padWindow = (page: Page) => page.getByRole('region', { name: 'Pad', exact: true })
const tab = (page: Page, name: string) => padWindow(page).getByRole('tab', { name, exact: true })

const openPad = async (page: Page) => {
  await sidebarButton(page, 'Pad', { exact: true }).click()
  await expect(pad(padWindow(page))).toBeEditable()
  return padWindow(page)
}

const padAction = async (page: Page, action: string) => {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await padWindow(page).getByRole('button', { name: 'Pad actions' }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

const shot = async (page: Page, name: string) => {
  await page.mouse.move(700, 300)
  await page.waitForFunction(() => document.getAnimations().every((one) => one.playState !== 'running'))
  await page.screenshot({ path: test.info().outputPath(name) })
}

const boxOf = async (locator: Locator) => (await locator.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }

test('the tabs, New pad and the tab menu sit in the window header, one row high', async ({ page }) => {
  await page.goto('/')
  const open = await openPad(page)
  const row = await boxOf(
    open
      .locator('div')
      .filter({ has: page.getByRole('button', { name: 'Close pad' }) })
      .filter({ has: page.getByRole('tablist', { name: 'Pads' }) })
      .last(),
  )
  expect(row.height, 'the Calm window header is 40 px').toBe(40)
  for (const part of [
    open.getByRole('tablist', { name: 'Pads' }),
    open.getByRole('button', { name: 'New pad' }),
    open.getByRole('button', { name: 'Pad actions' }),
    open.getByRole('button', { name: 'Close pad' }),
  ]) {
    const box = await boxOf(part)
    expect(box.y, 'in the header row').toBeGreaterThanOrEqual(row.y)
    expect(box.y + box.height, 'in the header row').toBeLessThanOrEqual(row.y + row.height)
  }
  const field = await boxOf(pad(open))
  expect(field.y - (row.y + row.height), 'the text starts right under the header').toBeLessThanOrEqual(1)
  await expect(open.getByText('Pad', { exact: true }), 'the tab is the title').toHaveCount(1)
})

test('pads are tabs: add one, switch, and a reload keeps both and the open tab', async ({ page, request }) => {
  await page.goto('/')
  const open = await openPad(page)
  await pad(open).fill('milk')
  await expectSaved(request, 'milk')

  await open.getByRole('button', { name: 'New pad' }).click()
  await expect(tab(page, 'Pad 2')).toHaveAttribute('aria-selected', 'true')
  await expect(pad(open)).toHaveValue('')
  await pad(open).fill('deploy notes')
  await expectSaved(request, 'deploy notes', 'Pad 2')
  await tab(page, 'Pad').click()
  await expect(pad(open)).toHaveValue('milk')
  await tab(page, 'Pad 2').click()

  await page.reload()
  await expect(tab(page, 'Pad 2')).toHaveAttribute('aria-selected', 'true')
  await expect(pad(padWindow(page))).toHaveValue('deploy notes')
  await tab(page, 'Pad').click()
  await expect(pad(padWindow(page))).toHaveValue('milk')
  expect(await padTabs(request)).toHaveLength(2)
})

test('a tab is renamed in place, moved, and closed with Undo', async ({ page, request }) => {
  await page.goto('/')
  const open = await openPad(page)
  await open.getByRole('button', { name: 'New pad' }).click()
  await expect(tab(page, 'Pad 2')).toHaveAttribute('aria-selected', 'true')
  await pad(open).fill('call the bank')
  await expectSaved(request, 'call the bank', 'Pad 2')

  await tab(page, 'Pad 2').dblclick()
  await open.getByRole('textbox', { name: 'Pad name' }).fill('Errands')
  await open.getByRole('textbox', { name: 'Pad name' }).press('Enter')
  await expect(tab(page, 'Errands')).toBeVisible()
  await padAction(page, 'Rename')
  const field = open.getByRole('textbox', { name: 'Pad name' })
  await expect(field).toBeFocused()
  await field.fill('Work')
  await field.press('Escape')
  await expect(tab(page, 'Errands'), 'Esc keeps the old name').toBeVisible()
  await expect(open, 'Esc in the name field leaves the window open').toBeVisible()

  await padAction(page, 'Move left')
  await expect(open.getByRole('tab')).toHaveText(['Errands', 'Pad'])
  await expect.poll(async () => (await padTabs(request)).map((one) => one.name)).toEqual(['Errands', 'Pad'])

  await padAction(page, 'Close pad')
  const dialog = page.getByRole('dialog', { name: 'Close pad' })
  await expect(dialog).toContainText('This deletes the pad and its text')
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect(tab(page, 'Errands')).toHaveCount(0)
  await expect(tab(page, 'Pad')).toHaveAttribute('aria-selected', 'true')
  const toast = toasts(page).filter({ hasText: 'Deleted the pad Errands' })
  await (await armed(toast.getByRole('button', { name: 'Undo' }))).click()
  await expect(open.getByRole('tab')).toHaveText(['Errands', 'Pad'])
  await expect(tab(page, 'Errands')).toHaveAttribute('aria-selected', 'true')
  await expect(pad(open)).toHaveValue('call the bank')
  await expect.poll(async () => (await padTabs(request)).map((one) => one.name)).toEqual(['Errands', 'Pad'])
})

test('many tabs scroll sideways with the open one in view, and the last pad stays', async ({ page, request }) => {
  for (const name of ['Groceries', 'A rather long name for a pad of notes', 'Ideas', 'Reading', 'Trips', 'Gifts']) {
    expect((await request.post('/api/mods/text-pad/pads', { data: { name } })).status()).toBe(200)
  }
  await page.goto('/')
  const open = await openPad(page)
  const strip = open.getByRole('tablist', { name: 'Pads' })
  expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await tab(page, 'Pad').click()
  await open.getByRole('button', { name: 'New pad' }).click()
  await expect(tab(page, 'Pad 8')).toBeInViewport()
  const long = tab(page, 'A rather long name for a pad of notes')
  expect(await long.evaluate((el) => el.scrollWidth > el.clientWidth), 'a long name truncates').toBe(true)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'pad-tabs-desktop-dark.png')
  await page.emulateMedia({ colorScheme: 'light' })
  await shot(page, 'pad-tabs-desktop-light.png')

  await clearPad(request)
  await page.reload()
  await padWindow(page).getByRole('button', { name: 'Pad actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Close pad' })).toBeDisabled()
})

test('at the most pads, New pad says so in a plain line', async ({ page, request }) => {
  for (let n = 2; n <= 20; n += 1) {
    expect((await request.post('/api/mods/text-pad/pads', { data: {} })).status()).toBe(200)
  }
  await page.goto('/')
  const open = await openPad(page)
  await open.getByRole('button', { name: 'New pad' }).click()
  await expect(open.getByText('20 pads is the most there can be. Close one to add another.')).toBeVisible()
  expect(await padTabs(request)).toHaveLength(20)
})
