import {
  doctorRead,
  FIRST_DAY,
  firstDayCard,
  missingOnly,
  seedAgent,
  serveDoctor,
  serveNoAgents,
  setupButton,
  setupList,
} from './support/doctor.js'
import { expect, test } from './support/fixtures.js'
import { healthSheet, reachHealthButton } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { expectReach } from './support/reach-check.js'

test('a phone on a brand-new install sees what is missing first on Home and fixes it by touch', async ({ page }) => {
  await serveNoAgents(page)
  await serveDoctor(page, () => FIRST_DAY)
  await page.goto('/#home')
  const card = firstDayCard(page)
  await expect(card.getByRole('listitem')).toHaveCount(3)
  await expect(setupButton(page)).toHaveCount(0)
  await expectFitsPhone(page, 'Home with the first-day card')
  const start = card.getByRole('button', { name: 'Start for First agent' })
  await expectTouchTarget(start)
  await expectTouchTarget(card.getByRole('button', { name: 'Dismiss' }), 'dismiss', 'both')
  await start.tap()
  await expect(page).toHaveURL(/#agents\/new$/)

  await page.goto('/#home')
  await firstDayCard(page).getByRole('button', { name: 'Details for Sandbox' }).tap()
  const doctor = page.getByRole('dialog', { name: 'Doctor' })
  await expect(doctor.getByRole('region', { name: 'Sandbox' })).toContainText('sudo sysctl kernel.userns=1')
  await expectTouchTarget(doctor.getByRole('button', { name: 'Check again' }))
  await expectFitsPhone(page, 'the Doctor list')
  await page.keyboard.press('Escape')

  await firstDayCard(page).getByRole('button', { name: 'Dismiss' }).tap()
  await expect(firstDayCard(page)).toHaveCount(0)
})

test.describe('a phone on an install with agents', () => {
  test.beforeAll(seedAgent)

  test('opens what is missing from the caution button as a sheet and fixes it by touch', async ({ page }) => {
    await serveDoctor(page, () => missingOnly(['section-sandbox', 'push']))
    await page.goto('/#home')
    const button = setupButton(page)
    await expect(button).toHaveText('2')
    await expect(firstDayCard(page)).toHaveCount(0)
    await expectTouchTarget(button, 'caution button', 'both')
    await button.tap()
    const list = setupList(page)
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expectFitsPhone(page, 'the setup list on Home')
    const push = list.getByRole('button', { name: 'Notifications for Push' })
    await expectTouchTarget(push)
    await expectTouchTarget(list.getByRole('button', { name: 'Dismiss' }), 'dismiss', 'both')
    await expectTouchTarget(list.getByRole('button', { name: 'Close' }), 'close', 'both')
    await expectReach(page, true)
    await push.tap()
    await expect(page).toHaveURL(/#settings\/notifications$/)

    await page.goto('/#home')
    await setupButton(page).tap()
    await setupList(page).getByRole('button', { name: 'Close' }).tap()
    await expect(setupList(page)).toHaveCount(0)
    await setupButton(page).tap()
    await setupList(page).getByRole('button', { name: 'Dismiss' }).tap()
    await expect(setupButton(page)).toHaveCount(0)
  })

  test('shows no caution button when nothing is missing', async ({ page }) => {
    await serveDoctor(page, () => missingOnly([]))
    const read = doctorRead(page)
    await page.goto('/#home')
    await read
    await expect(page.getByTestId('home-graph')).toBeVisible()
    await expect(setupButton(page)).toHaveCount(0)
    await expect(firstDayCard(page)).toHaveCount(0)
  })
})

test('a phone opens Doctor from the Status sheet', async ({ page }) => {
  await serveDoctor(page, () => FIRST_DAY)
  await page.goto('/#agents')
  await (await reachHealthButton(page)).tap()
  const row = healthSheet(page).getByRole('button', { name: /^Doctor: 1 check passes, 2 warnings, 1 failing$/ })
  await expectTouchTarget(row)
  await row.tap()
  const doctor = page.getByRole('dialog', { name: 'Doctor' })
  await expect(doctor.getByRole('region', { name: 'Runtime' })).toContainText('node 24.11.0')
  await expectFitsPhone(page, 'the Doctor list from Status')
})
