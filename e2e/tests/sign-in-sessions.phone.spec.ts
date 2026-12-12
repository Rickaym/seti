import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import {
  apiStatus,
  loadWithNotices,
  otherBrowser,
  pairDevice,
  sessionsCard,
  signInNotice,
  signInWithToken,
} from './support/sign-in-sessions.js'

test.describe('browser sessions on a phone', () => {
  test.use({ extraHTTPHeaders: {} })

  test('lists sessions and revokes one and then the others with a finger', async ({
    page,
    context,
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? ''
    await signInWithToken(context.request, origin)
    const firefox = await otherBrowser(browser, origin)
    await page.goto('/#settings/signin')
    const card = sessionsCard(page)
    const rows = card.getByTestId('auth-session')
    await expect(rows.filter({ hasText: 'This device' })).toHaveCount(1)
    await expectFitsPhone(page, 'the sign-in settings')
    const revoke = rows.filter({ hasText: 'Firefox on Windows' }).first().getByRole('button', { name: 'Revoke' })
    await expectTouchTarget(revoke, 'Revoke')
    await revoke.tap()
    await expect.poll(async () => apiStatus(firefox)).toBe(401)

    const more = await otherBrowser(browser, origin)
    await page.reload()
    const others = card.getByRole('button', { name: 'Revoke others' })
    await expectTouchTarget(others, 'Revoke others')
    await others.tap()
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).tap()
    await expect(rows).toHaveCount(1)
    expect(await apiStatus(more)).toBe(401)
    expect(await apiStatus(context)).toBe(200)
    await more.close()
    await firefox.close()
  })

  test('a newly paired device shows a notice that opens the sessions', async ({ page, context, baseURL }) => {
    const origin = baseURL ?? ''
    await signInWithToken(context.request, origin)
    await loadWithNotices(page, '/')
    const { name, remove } = await pairDevice(context.request, origin)
    await loadWithNotices(page)
    const notice = await signInNotice(page, name)
    await expect(notice).toContainText(`"${name}" (Android) was paired as a device`)
    const open = notice.getByRole('button', { name: 'Sessions' })
    await expectTouchTarget(open, 'Sessions')
    await open.tap()
    await expect(page).toHaveURL(/#settings\/signin$/)
    await expect(sessionsCard(page)).toBeVisible()
    await remove()
  })
})
