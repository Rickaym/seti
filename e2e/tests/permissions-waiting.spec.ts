import { expect, test } from './support/fixtures.js'
import { serveWaitingCall, WAITING_CALL } from './support/waiting-requests.js'

test("Waiting for you shows Seti's reading of the call, with the agent's description under it", async ({ page }) => {
  const title = await serveWaitingCall(page)
  await page.goto('/#settings/permissions')
  const row = page.getByRole('region', { name: 'Waiting for you' }).getByRole('button', { name: new RegExp(title) })
  await expect(row.locator('code')).toHaveText(WAITING_CALL.summary)
  await expect(row).toContainText(`Bash: ${WAITING_CALL.summary}`)
  const lines = row.locator('.grid > span')
  await expect(lines.first()).toContainText(WAITING_CALL.summary)
  await expect(lines.first()).not.toContainText(WAITING_CALL.description)
  await expect(lines.last()).toHaveText(WAITING_CALL.description)
})
