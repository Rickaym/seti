import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { expectStepUp, otherPushDevice, passkeySession, removePasskey } from './support/step-up.js'

test.describe('passkey checks before device changes on a phone', () => {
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
    await added.getByRole('button', { name: 'Rename' }).tap()
    await added.getByRole('textbox').fill('Phone checked key')
    await expectStepUp(page, 'PATCH', /\/api\/auth\/passkeys\/[^/]+$/, async () => {
      await added.getByRole('button', { name: 'Save' }).tap()
    })
    await expect(main.getByTestId('passkey').filter({ hasText: 'Phone checked key' })).toHaveCount(1)

    await expectStepUp(page, 'POST', /\/api\/devices\/pairing$/, async () => {
      await main.getByRole('region', { name: 'Phones' }).getByRole('button', { name: 'Pair phone' }).tap()
    })
    const dialog = page.getByRole('dialog', { name: 'Pair phone' })
    await expect(dialog.getByRole('img', { name: 'Pairing QR code' })).toBeVisible()
    await expectFitsPhone(page, 'the pairing dialog')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    const label = await otherPushDevice(request, home)
    await page.goto(`${home}/#settings/notifications`)
    await page.reload()
    const devices = main.getByRole('region', { name: 'Push devices' })
    await expect(devices).toContainText(label)
    await expectStepUp(page, 'DELETE', /\/api\/notifications\/devices\/[^/]+$/, async () => {
      await devices.getByRole('button', { name: `Remove ${label}` }).tap()
    })
    await expect(devices).not.toContainText(label)
    await removePasskey(request, home, 'Phone checked key')
  })
})
