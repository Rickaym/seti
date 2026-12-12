import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { menu, menuButton } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { clearPad, expectSaved, pad } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearPad(request)
})

const tools = (page: Page) => page.getByRole('navigation', { name: 'Tools' })

const openMenu = async (page: Page) => {
  await menuButton(page).tap()
  return menu(page)
}

test('the pad sits at the end of More under the tools, saves itself and is there after a reload', async ({
  page,
  request,
}) => {
  await page.goto('/')
  const more = await openMenu(page)
  const field = pad(more)
  await expect(field).toBeEditable()
  await field.scrollIntoViewIfNeeded()
  const [fieldBox, toolsBox] = [await field.boundingBox(), await tools(page).boundingBox()]
  expect(fieldBox?.y ?? 0, 'the pad sits under the tools').toBeGreaterThanOrEqual(
    (toolsBox?.y ?? 0) + (toolsBox?.height ?? 0),
  )
  expect(fieldBox?.height ?? 0, 'the pad keeps a usable height').toBeGreaterThanOrEqual(150)
  await expectFitsPhone(page, 'More with the pad')
  await field.tap()
  const slot = more.locator('[data-slot="nav-bottom"]')
  await expect(slot.getByRole('textbox')).toHaveCount(1)
  await expect(slot.getByRole('tab'), 'the single pad shows as one tab').toHaveCount(1)
  const buttons = await slot.getByRole('button').evaluateAll((all) => all.map((b) => b.ariaLabel))
  expect(buttons, 'besides its tabs the pad holds New pad and the tab menu').toEqual(['New pad', 'Pad actions'])

  await field.fill('pick up keys')
  await expectSaved(request, 'pick up keys')
  await page.reload()
  await expect(pad(await openMenu(page))).toHaveValue('pick up keys')
})

test('with the keyboard open the pad keeps its height in view and More scrolls', async ({ page }) => {
  await page.goto('/')
  const more = await openMenu(page)
  const field = pad(more)
  await expect(field).toBeEditable()
  await field.tap()
  const size = page.viewportSize() ?? { width: 390, height: 844 }
  await page.setViewportSize({ width: size.width, height: Math.round(size.height / 2) })
  await expect(field).toBeFocused()
  await expect(page.locator('html')).toHaveAttribute('data-typing', '')
  await field.evaluate((node) => {
    node.scrollIntoView({ block: 'nearest' })
  })
  await expect(field).toBeInViewport({ ratio: 1 })
  expect((await field.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(150)
  expect(await more.evaluate((region) => region.scrollHeight > region.clientHeight)).toBe(true)
})

test('a phone keeps the pad in the menu, never as a floating window', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('seti.text-pad.window', JSON.stringify({ open: true, frame: null }))
  })
  await page.goto('/')
  await expect(menuButton(page)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Pad' })).toHaveCount(0)
  await expect(pad(await openMenu(page))).toBeEditable()
})
