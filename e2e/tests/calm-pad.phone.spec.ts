import { expect, test } from './support/fixtures.js'
import { menu, menuButton, startLayout } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { clearPad, expectSaved, pad } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearPad(request)
})

test('with the Calm layout off the phone pad stays in the menu drawer', async ({ page }) => {
  await page.goto('/')
  await menuButton(page).tap()
  await expect(pad(menu(page))).toBeEditable()
})

test('in the Calm layout the phone pad sits under More, with its tabs in reach', async ({ page, request }) => {
  await startLayout(page.context(), 'calm')
  await page.goto('/#home')
  await menuButton(page).tap()
  const more = menu(page)
  const field = pad(more)
  await expect(field).toBeEditable()
  await expect(field).toHaveCSS('font-family', /JetBrains Mono/)
  await expectTouchTarget(more.getByRole('button', { name: 'New pad' }))
  await field.fill('phone calm note')
  await expectSaved(request, 'phone calm note')
  await expectFitsPhone(page, 'the Calm pad under More')
})
