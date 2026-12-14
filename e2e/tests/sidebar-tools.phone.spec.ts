import { awayState, awayTool, clearAway } from './support/away.js'
import { expect, test } from './support/fixtures.js'
import { menu, menuButton, statusBar } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { planAccount, servePlan, showDreams } from './support/sidebar-tools.js'

test.use({ ownSeti: 'sidebar-tools.phone' })

test.afterEach(async ({ request }) => {
  await clearAway(request)
})

test('More keeps Away, Terminals and Dreams as tiles, and Away is one tap on and off', async ({ page, request }) => {
  await showDreams(page)
  await servePlan(page, planAccount(62, 20))
  await page.goto('/#home')
  await menuButton(page).tap()
  const grid = menu(page).getByRole('navigation', { name: 'Tools' })
  for (const name of ['Away', 'Terminals', 'Dreams', 'Context', 'Settings']) {
    await expectTouchTarget(grid.getByRole('button', { name, exact: true }), `${name} tile`, 'both')
  }
  await expect(statusBar(page).getByRole('button', { name: /^Claude account/ })).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: /^Away/ })).toHaveCount(0)
  await expectFitsPhone(page, 'More with the Away tile')

  const away = await awayTool(page)
  await away.tap()
  await expect(away).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await awayState(request)).toMatchObject({ on: true, mode: 'hold' })
  await expectFitsPhone(page, 'More with Away on')
  await away.tap()
  await expect.poll(async () => (await awayState(request)).on).toBe(false)

  await page.goto('/#home')
  await menuButton(page).tap()
  await grid.getByRole('button', { name: 'Terminals', exact: true }).tap()
  await expect(page).toHaveURL(/#agents\/terminal$/)
})
