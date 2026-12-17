import { randomUUID } from 'node:crypto'
import type { SshStatus } from '@seti/shared'
import { openSeedDb } from './support/db.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { clearSsh } from './support/ssh.js'

test.describe('a password ssh host on the phone', () => {
  test.afterEach(async ({ request }) => {
    await clearSsh(request)
  })

  test('is added with a password from the phone, which the page never shows again', async ({ page, request }) => {
    const password = `e2e-${randomUUID()}`
    await page.goto('/#settings/ssh')
    const main = page.getByRole('main')
    await main.getByRole('button', { name: 'New SSH host' }).tap()
    const dialog = page.getByRole('dialog', { name: 'New SSH host' })
    const choice = dialog.getByRole('group', { name: 'Login' }).getByRole('button', { name: 'Password' })
    await expectTouchTarget(choice)
    await choice.tap()
    const field = dialog.getByLabel('Password', { exact: true })
    await expectTouchTarget(field)
    await field.fill(password)
    await dialog.getByLabel('Host name').fill('203.0.113.61')
    await dialog.getByLabel('User').fill('files')
    await dialog.getByLabel('Alias').fill('phone-box')
    await expectFitsPhone(page, 'new password host')
    await dialog.getByRole('button', { name: 'Add' }).tap()
    await expect(main.getByRole('heading', { name: 'phone-box', level: 2 })).toBeVisible()

    expect((await apiData<SshStatus>(request, '/ssh')).hosts).toMatchObject([{ alias: 'phone-box', auth: 'password' }])
    const card = main.getByRole('region', { name: 'Connection', exact: true })
    await expect(card.getByLabel('Password', { exact: true })).toHaveValue('')
    await expectTouchTarget(card.getByRole('button', { name: 'Key' }))
    await expectFitsPhone(page, 'password host page')
    await expect(page.locator('body')).not.toContainText(password)

    const db = openSeedDb()
    await db.run(
      "UPDATE ssh_host SET login_refused = 'The host refused the password.', login_refused_at = ? WHERE alias = ?",
      new Date().toISOString(),
      'phone-box',
    )
    await db.close()
    await page.reload()
    await expect(card.getByRole('status')).toContainText('Type the password again and save, or run Check host.')
    await expectFitsPhone(page, 'password host whose login stopped')
  })
})
