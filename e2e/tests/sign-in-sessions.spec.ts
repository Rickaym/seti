import { expect, test } from './support/fixtures.js'
import { notices } from './support/request-notices.js'
import {
  apiStatus,
  loadWithNotices,
  otherBrowser,
  pairDevice,
  sessionsCard,
  signInNotice,
  signInWithToken,
} from './support/sign-in-sessions.js'

test.describe('browser sessions', () => {
  test.use({ extraHTTPHeaders: {} })

  test('lists each session by device, revokes one, then every other', async ({ page, context, browser, baseURL }) => {
    const origin = baseURL ?? ''
    await signInWithToken(context.request, origin)
    const firefox = await otherBrowser(browser, origin)
    await page.goto('/#settings/signin')
    const card = sessionsCard(page)
    const rows = card.getByTestId('auth-session')
    await expect(rows.filter({ hasText: 'This device' })).toHaveCount(1)
    await expect(rows.filter({ hasText: 'This device' })).toContainText('local token')
    const other = rows.filter({ hasText: 'Firefox on Windows' }).first()
    await other.getByRole('button', { name: 'Revoke' }).click()
    await expect.poll(async () => apiStatus(firefox)).toBe(401)

    const more = [await otherBrowser(browser, origin), await otherBrowser(browser, origin)]
    await page.reload()
    await card.getByRole('button', { name: 'Revoke others' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('This device')
    for (const each of more) {
      expect(await apiStatus(each)).toBe(401)
      await each.close()
    }
    expect(await apiStatus(context)).toBe(200)
    await firefox.close()
  })

  test('a newly paired device shows a notice that stays and opens the sessions', async ({ page, context, baseURL }) => {
    const origin = baseURL ?? ''
    await signInWithToken(context.request, origin)
    await loadWithNotices(page, '/')
    const { name, remove } = await pairDevice(context.request, origin)
    await loadWithNotices(page)
    const notice = await signInNotice(page, name)
    await expect(notice).toContainText('New paired device')
    await expect(notice).toContainText(`"${name}" (Android) was paired as a device`)
    await notice.getByRole('button', { name: 'Sessions' }).click()
    await expect(page).toHaveURL(/#settings\/signin$/)
    await expect(sessionsCard(page)).toBeVisible()
    await expect(notice).toHaveCount(0)
    await loadWithNotices(page)
    await expect(sessionsCard(page)).toBeVisible()
    await expect(notices(page).getByRole('region', { name: 'Sign-in' })).toHaveCount(0)
    await remove()
  })
})
