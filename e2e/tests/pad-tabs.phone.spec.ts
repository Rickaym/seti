import type { Locator, Page } from '@playwright/test'
import { armed, expect, test, toasts } from './support/fixtures.js'
import { menu, menuButton } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { clearPad, expectSaved, pad, padTabs } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearPad(request)
})

const openMenu = async (page: Page) => {
  await menuButton(page).tap()
  const drawer = menu(page)
  await expect(pad(drawer)).toBeEditable()
  return drawer
}

const tab = (drawer: Locator, name: string) => drawer.getByRole('tab', { name, exact: true })

const padAction = async (page: Page, drawer: Locator, action: string) => {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await drawer.getByRole('button', { name: 'Pad actions' }).tap()
  await page.getByRole('menuitem', { name: action }).tap()
}

const heightOf = async (locator: Locator) => (await locator.boundingBox())?.height ?? 0

test('on a phone pads are tabs: add, type, switch, and a reload keeps both', async ({ page, request }) => {
  await page.goto('/')
  let drawer = await openMenu(page)
  const fieldBefore = await heightOf(pad(drawer))
  await pad(drawer).fill('pick up keys')
  await expectSaved(request, 'pick up keys')
  await drawer.getByRole('button', { name: 'New pad' }).tap()
  await expect(tab(drawer, 'Pad 2')).toHaveAttribute('aria-selected', 'true')
  await pad(drawer).fill('book the flat')
  await expectSaved(request, 'book the flat', 'Pad 2')
  for (const target of [tab(drawer, 'Pad 2'), drawer.getByRole('button', { name: 'New pad' })]) {
    expect(await heightOf(target), 'tabs and buttons are touch-sized').toBeGreaterThanOrEqual(44)
  }
  expect(await heightOf(pad(drawer)), 'a second tab takes no height from the text').toBe(fieldBefore)
  const row = await drawer.getByRole('tablist', { name: 'Pads' }).boundingBox()
  const actions = await drawer.getByRole('button', { name: 'Pad actions' }).boundingBox()
  const field = await pad(drawer).boundingBox()
  expect(actions?.y, 'the actions stay in the tabs row').toBe(row?.y)
  expect(
    (field?.y ?? 0) - (row?.y ?? 0) - (row?.height ?? 0),
    'the text sits right under the one row',
  ).toBeLessThanOrEqual(1)
  await expectFitsPhone(page, 'pad with two tabs')
  await page.screenshot({ path: test.info().outputPath('pad-tabs-phone.png') })
  await tab(drawer, 'Pad').tap()
  await expect(pad(drawer)).toHaveValue('pick up keys')

  await page.reload()
  drawer = await openMenu(page)
  await expect(tab(drawer, 'Pad')).toHaveAttribute('aria-selected', 'true')
  await expect(pad(drawer)).toHaveValue('pick up keys')
  await tab(drawer, 'Pad 2').tap()
  await expect(pad(drawer)).toHaveValue('book the flat')
})

test('on a phone the tab menu renames, moves and closes a pad, with Undo', async ({ page, request }) => {
  await page.goto('/')
  const drawer = await openMenu(page)
  await drawer.getByRole('button', { name: 'New pad' }).tap()
  await expect(tab(drawer, 'Pad 2')).toHaveAttribute('aria-selected', 'true')
  await pad(drawer).fill('call the bank')
  await expectSaved(request, 'call the bank', 'Pad 2')

  await padAction(page, drawer, 'Rename')
  const name = drawer.getByRole('textbox', { name: 'Pad name' })
  await expect(name).toBeFocused()
  await name.fill('Errands')
  await name.press('Enter')
  await expect(tab(drawer, 'Errands')).toBeVisible()
  await padAction(page, drawer, 'Move left')
  await expect(drawer.getByRole('tab')).toHaveText(['Errands', 'Pad'])

  await padAction(page, drawer, 'Close pad')
  const dialog = page.getByRole('dialog', { name: 'Close pad' })
  await dialog.getByRole('button', { name: 'Delete' }).tap()
  await expect(tab(drawer, 'Errands')).toHaveCount(0)
  const toast = toasts(page).filter({ hasText: 'Deleted the pad Errands' })
  await (await armed(toast.getByRole('button', { name: 'Undo' }))).tap()
  await expect(drawer.getByRole('tab')).toHaveText(['Errands', 'Pad'])
  await expect(pad(drawer)).toHaveValue('call the bank')
  await expect.poll(async () => (await padTabs(request)).map((one) => one.name)).toEqual(['Errands', 'Pad'])
})

test('on a phone many tabs scroll sideways without widening the drawer', async ({ page, request }) => {
  for (const name of ['Groceries', 'Ideas', 'Reading', 'Trips', 'Gifts', 'Recipes']) {
    expect((await request.post('/api/mods/text-pad/pads', { data: { name } })).status()).toBe(200)
  }
  await page.goto('/')
  const drawer = await openMenu(page)
  const strip = drawer.getByRole('tablist', { name: 'Pads' })
  expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expectFitsPhone(page, 'pad with many tabs')
  await tab(drawer, 'Recipes').tap()
  await expect(tab(drawer, 'Recipes')).toBeInViewport({ ratio: 0.95 })
  await page.screenshot({ path: test.info().outputPath('pad-tabs-phone-many.png') })
})
