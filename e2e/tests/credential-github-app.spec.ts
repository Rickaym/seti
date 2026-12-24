import { expect, test, toasts } from './support/fixtures.js'
import {
  APP_CLIENT_ID,
  BAD_CLIENT_ID,
  CHECKING,
  expectNoKey,
  fakeGitHubApp,
  FAKE_KEY,
  REFUSED,
  SHOWN,
} from './support/github-app.js'

test.use({ allowedHttpStatuses: [400], failureToasts: true })

test("a credential's GitHub App is set from a key file, checked, tested and removed", async ({ page }) => {
  const fake = await fakeGitHubApp(page)
  await page.goto('/#settings/credentials/default')
  const github = page.getByRole('main').getByRole('region', { name: 'GitHub', exact: true })
  await expect(github).toContainText('else the GitHub App where it is installed')
  await expect(github).toContainText('GitHub AppNot set')
  await expect(github.getByRole('button', { name: 'Test' })).toHaveCount(0)
  await expect(github.getByRole('button', { name: 'Remove' })).toHaveCount(0)

  await github.getByRole('button', { name: 'Set', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Set GitHub App' })
  await dialog.getByLabel('Client id').fill(BAD_CLIENT_ID)
  const chooser = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Key file' }).click()
  await (await chooser).setFiles({ name: 'e2e.pem', mimeType: 'application/x-pem-file', buffer: Buffer.from(FAKE_KEY) })
  await expect(dialog.getByRole('status')).toHaveText('Key loaded, 8 lines')
  await expect(dialog.getByLabel('Private key')).toHaveCount(0)
  await expectNoKey(page)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).filter({ hasText: REFUSED })).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await expect(dialog.getByLabel('Private key')).toHaveValue('')
  await expectNoKey(page)

  await dialog.getByLabel('Client id').fill(APP_CLIENT_ID)
  await dialog.getByLabel('Private key').fill(FAKE_KEY)
  await expect(dialog.getByRole('status')).toHaveText('Key loaded, 8 lines')
  await dialog.getByRole('button', { name: 'Clear' }).click()
  await expect(dialog.getByLabel('Private key')).toHaveValue('')
  await dialog.getByLabel('Private key').fill(FAKE_KEY)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).filter({ hasText: 'GitHub App saved: e2e-helper[bot]' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(fake.sent.map((body) => body.client_id)).toEqual([BAD_CLIENT_ID, APP_CLIENT_ID])
  expect(fake.sent.every((body) => body.private_key === FAKE_KEY.trim())).toBe(true)
  await expect(github).toContainText('e2e-helper[bot]')
  await expect(github).toContainText('On e2e-org, e2e-user')
  await expectNoKey(page)

  fake.app = CHECKING
  await page.reload()
  await expect(github.getByRole('status')).toHaveText('Checking with GitHub')
  await expect(github).toContainText(APP_CLIENT_ID)
  await expect(github.getByRole('button', { name: 'Test' })).toBeVisible()
  fake.app = SHOWN
  await expect(github.getByRole('status')).toHaveCount(0, { timeout: 10_000 })
  await expect(github).toContainText('On e2e-org, e2e-user')

  fake.tested = { ...SHOWN, error: 'GitHub said the App is suspended' }
  await github.getByRole('button', { name: 'Test' }).click()
  await expect(
    toasts(page).filter({ hasText: 'GitHub App test failed: GitHub said the App is suspended' }),
  ).toBeVisible()
  await expect(github.getByRole('alert')).toHaveText('GitHub said the App is suspended')
  fake.tested = SHOWN
  await github.getByRole('button', { name: 'Test' }).click()
  await expect(toasts(page).filter({ hasText: 'Signed in as e2e-helper[bot]' })).toBeVisible()
  await expect(github.getByRole('alert')).toHaveCount(0)

  await github.getByRole('button', { name: 'Replace' }).click()
  const replace = page.getByRole('dialog', { name: 'Replace GitHub App' })
  await expect(replace.getByLabel('Client id')).toHaveValue(APP_CLIENT_ID)
  await expect(replace.getByLabel('Private key')).toHaveValue('')
  await replace.getByRole('button', { name: 'Cancel' }).click()

  await github.getByRole('button', { name: 'Remove' }).click()
  const confirm = page.getByRole('dialog', { name: 'Remove GitHub App' })
  await expect(confirm).toContainText('Agents using Default stop signing in as e2e-helper[bot] at their next start.')
  await expect(confirm).toContainText('Owners without their own token get no GitHub sign-in.')
  await confirm.getByRole('button', { name: 'Remove' }).click()
  await expect(toasts(page).filter({ hasText: 'GitHub App removed' })).toBeVisible()
  await expect(github).toContainText('GitHub AppNot set')

  await page.getByRole('main').getByRole('button', { name: 'Back to credentials' }).click()
  const row = page
    .getByRole('main')
    .getByRole('list', { name: 'Credentials' })
    .getByRole('listitem', { name: 'Default' })
  await expect(row).toContainText('No tokens')
  fake.app = SHOWN
  await page.reload()
  await expect(row).toContainText('GitHub App')
})
