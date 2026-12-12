import { FIRST_DAY, firstDayCard, serveDoctor } from './support/doctor.js'
import { expect, test } from './support/fixtures.js'
import { healthSheet, reachHealthButton } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('a phone sees what is missing first on Home and fixes it by touch', async ({ page }) => {
  await serveDoctor(page, () => FIRST_DAY)
  await page.goto('/#home')
  const card = firstDayCard(page)
  await expect(card.getByRole('listitem')).toHaveCount(3)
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
