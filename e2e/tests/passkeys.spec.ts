import type { AuditPage, PasskeyInfo } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { statusBar } from './support/frame.js'
import { onLocalhost, setupCode, virtualAuthenticator } from './support/setup-code.js'
import { expectStepUp, otherPushDevice, passkeySession, removePasskey } from './support/step-up.js'

test.describe('passkey sign-in', () => {
  test.use({ extraHTTPHeaders: {}, allowedHttpStatuses: [401] })

  test('enrolls with a setup code from the host, then signs in with the passkey', async ({
    page,
    context,
    baseURL,
  }) => {
    test.slow(true, 'The setup-code CLI starts its own tsx process')
    await virtualAuthenticator(context, page)
    const home = onLocalhost(baseURL ?? '')
    await page.goto(`${home}/`)
    await expect(page.getByRole('heading', { name: 'Sign in to Seti' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Passkey' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Setup code' }).click()
    await expect(page.getByText('pnpm setup-code', { exact: true })).toBeVisible()
    await page.getByLabel('Setup code').fill(setupCode().toLowerCase())
    await page.getByRole('button', { name: 'Add passkey' }).click()
    await expect(page.getByRole('heading', { name: 'Sign in to Seti' })).toHaveCount(0)
    await expect(statusBar(page)).toBeVisible()

    await context.clearCookies()
    await page.reload()
    await page.getByRole('button', { name: 'Passkey' }).click()
    await expect(statusBar(page)).toBeVisible()
    await page.reload()
    await expect(statusBar(page)).toBeVisible()

    await page.goto(`${home}/#settings/signin`)
    const sessions = page.getByRole('region', { name: 'Sessions' })
    await expect(sessions.getByTestId('auth-session').filter({ hasText: 'This device' })).toHaveCount(1)
    await sessions
      .getByTestId('auth-session')
      .filter({ hasText: 'This device' })
      .getByRole('button', { name: 'Sign out' })
      .click()
    await expect(page.getByRole('heading', { name: 'Sign in to Seti' })).toBeVisible()
  })
})

test.describe('passkey settings', () => {
  test('adds, renames and removes a passkey', async ({ page, context, baseURL, request }) => {
    await virtualAuthenticator(context, page)
    await page.goto(`${onLocalhost(baseURL ?? '')}/#settings/signin`)
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { name: 'Sign-in', level: 2 })).toBeVisible()
    await expect(main.getByRole('switch', { name: 'Require passkey' })).toBeDisabled()

    const passkeys = main.getByRole('region', { name: 'Passkeys' })
    const before = (await apiData<PasskeyInfo[]>(request, '/auth/passkeys')).length
    await passkeys.getByRole('button', { name: 'Add' }).click()
    const rows = passkeys.getByTestId('passkey')
    await expect(rows).toHaveCount(before + 1)
    const added = rows.last()
    await expect(added).toContainText('localhost')

    await added.getByRole('button', { name: 'Rename' }).click()
    await added.getByRole('textbox').fill('Desk key')
    await added.getByRole('button', { name: 'Save' }).click()
    await expect(passkeys.getByText('Desk key')).toBeVisible()

    await passkeys
      .getByTestId('passkey')
      .filter({ hasText: 'Desk key' })
      .getByRole('button', { name: 'Remove' })
      .click()
    const removed = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' && new URL(response.url()).pathname.startsWith('/api/auth/passkeys/'),
    )
    const confirm = page.getByRole('dialog')
    await confirm.getByRole('button', { name: 'Remove' }).click()
    expect((await removed).ok()).toBe(true)
    await expect(confirm).toBeHidden()
    await expect(passkeys.getByText('Desk key')).toHaveCount(0)
    const audit = await apiData<AuditPage>(request, '/audit?kind=system.passkey_removed&limit=1')
    expect(JSON.stringify(audit)).toContain('Desk key')
  })
})

test.describe('passkey checks before device changes', () => {
  test.use({ extraHTTPHeaders: {}, allowedHttpStatuses: [401, 403] })

  test('confirms with the passkey to rename a passkey, pair a phone and remove another push device', async ({
    page,
    context,
    baseURL,
    request,
  }) => {
    const home = await passkeySession(context, page, baseURL ?? '')
    const main = page.getByRole('main')
    const added = main.getByRole('region', { name: 'Passkeys' }).getByTestId('passkey').last()
    await added.getByRole('button', { name: 'Rename' }).click()
    await added.getByRole('textbox').fill('Checked key')
    await expectStepUp(page, 'PATCH', /\/api\/auth\/passkeys\/[^/]+$/, async () => {
      await added.getByRole('button', { name: 'Save' }).click()
    })
    await expect(main.getByTestId('passkey').filter({ hasText: 'Checked key' })).toHaveCount(1)

    await expectStepUp(page, 'POST', /\/api\/devices\/pairing$/, async () => {
      await main.getByRole('region', { name: 'Phones' }).getByRole('button', { name: 'Pair phone' }).click()
    })
    const dialog = page.getByRole('dialog', { name: 'Pair phone' })
    await expect(dialog.getByRole('img', { name: 'Pairing QR code' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    const label = await otherPushDevice(request, home)
    await page.goto(`${home}/#settings/notifications`)
    await page.reload()
    const devices = main.getByRole('region', { name: 'Push devices' })
    await expect(devices).toContainText(label)
    await expectStepUp(page, 'DELETE', /\/api\/notifications\/devices\/[^/]+$/, async () => {
      await devices.getByRole('button', { name: `Remove ${label}` }).click()
    })
    await expect(devices).not.toContainText(label)
    await removePasskey(request, home, 'Checked key')
  })
})
