import { expect, test, toasts } from './support/fixtures.js'
import { APP_CLIENT_ID, CHECKING, expectNoKey, fakeGitHubApp, FAKE_KEY, SHOWN } from './support/github-app.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ failureToasts: true })

test("a credential's GitHub App is set, checked, tested and removed on a phone", async ({ page }) => {
  const fake = await fakeGitHubApp(page)
  await page.goto('/#settings/credentials/default')
  const github = page.getByRole('main').getByRole('region', { name: 'GitHub', exact: true })
  await expect(github).toContainText('GitHub AppNot set')
  await expectTouchTarget(github.getByRole('button', { name: 'Set', exact: true }))
  await github.getByRole('button', { name: 'Set', exact: true }).tap()

  const dialog = page.getByRole('dialog', { name: 'Set GitHub App' })
  await expectTouchTarget(dialog.getByRole('button', { name: 'Key file' }))
  await dialog.getByLabel('Client id').fill(APP_CLIENT_ID)
  await dialog.getByLabel('Private key').fill(FAKE_KEY)
  await expect(dialog.getByRole('status')).toHaveText('Key loaded, 8 lines')
  await expectTouchTarget(dialog.getByRole('button', { name: 'Clear' }))
  await expectFitsPhone(page, 'set GitHub App')
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(toasts(page).filter({ hasText: 'GitHub App saved: e2e-helper[bot]' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(fake.sent).toEqual([{ client_id: APP_CLIENT_ID, private_key: FAKE_KEY.trim() }])
  await expectNoKey(page)

  fake.app = CHECKING
  await page.reload()
  await expect(github.getByRole('status')).toHaveText('Checking with GitHub')
  fake.app = SHOWN
  await expect(github).toContainText('On e2e-org, e2e-user', { timeout: 10_000 })
  await expect(github).toContainText('e2e-helper[bot]')
  for (const name of ['Test', 'Replace', 'Remove']) {
    await expectTouchTarget(github.getByRole('button', { name }))
  }
  await expectFitsPhone(page, 'GitHub App row')

  fake.tested = { ...SHOWN, error: 'GitHub said the App is suspended' }
  await github.getByRole('button', { name: 'Test' }).tap()
  await expect(github.getByRole('alert')).toHaveText('GitHub said the App is suspended')
  await expectFitsPhone(page, 'GitHub App error')

  await github.getByRole('button', { name: 'Remove' }).tap()
  const confirm = page.getByRole('dialog', { name: 'Remove GitHub App' })
  await expect(confirm).toContainText('stop signing in as e2e-helper[bot]')
  await confirm.getByRole('button', { name: 'Remove' }).tap()
  await expect(toasts(page).filter({ hasText: 'GitHub App removed' })).toBeVisible()
  await expect(github).toContainText('GitHub AppNot set')
})
