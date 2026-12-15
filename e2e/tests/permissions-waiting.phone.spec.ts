import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { serveWaitingCall, WAITING_CALL } from './support/waiting-requests.js'

test("on a phone Waiting for you leads with Seti's reading of the call and fits", async ({ page }) => {
  const title = await serveWaitingCall(page)
  await page.goto('/#settings/permissions')
  const row = page.getByRole('region', { name: 'Waiting for you' }).getByRole('button', { name: new RegExp(title) })
  await expect(row.locator('code')).toHaveText(WAITING_CALL.summary)
  await expect(row).toContainText(WAITING_CALL.description)
  await expectTouchTarget(row, 'a waiting call')
  await expectFitsPhone(page, 'Waiting for you on a phone')
})
