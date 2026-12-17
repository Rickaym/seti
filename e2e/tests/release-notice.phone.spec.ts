import { expect, test } from './support/fixtures.js'
import { menu, menuButton } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { freshRelease, notesOf, releaseUpdate, serveReleaseUpdate } from './support/release-update.js'

test('on a phone More names a newer release, About shows its notes and command, and Dismiss hides it', async ({
  page,
}) => {
  const version = freshRelease()
  await serveReleaseUpdate(page, releaseUpdate(version, notesOf(version)))
  await page.goto('/')
  await expect(menuButton(page).locator('[data-news]')).toBeVisible()
  await menuButton(page).tap()
  const item = menu(page).getByRole('button', { name: `Seti ${version} is available and has upgrade notes` })
  await expectTouchTarget(item, 'the newer release item')
  await item.tap()
  await expect(page).toHaveURL(/#settings\/about$/)

  const update = page.getByRole('main').locator(`[data-update="available"][data-release="${version}"]`)
  await expect(update.getByRole('region', { name: 'Upgrade notes' })).toContainText('Re-pair the phone app once')
  await expect(update.getByLabel('Update command', { exact: true })).toHaveText('seti upgrade')
  const dismiss = update.getByRole('button', { name: 'Dismiss' })
  await expectTouchTarget(dismiss, 'Dismiss')
  await expectFitsPhone(page, 'About with a newer release')
  await dismiss.tap()
  await expect(dismiss).toHaveCount(0)

  await page.goto('/')
  await menuButton(page).tap()
  await expect(menu(page).getByRole('button', { name: /^Seti .* is available/ })).toHaveCount(0)
})
