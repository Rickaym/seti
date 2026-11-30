import { expect, test } from './support/fixtures.js'
import { mockMissingSecret, serverRow } from './support/mcp-sign-in.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('a phone asks for a missing client secret on the card and then offers the sign-in', async ({ page }) => {
  const bodies = await mockMissingSecret(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Client secret missing.')).toBeVisible()
  await expectFitsPhone(page, 'MCP client secret')
  const field = gmail.getByLabel('Client secret for gmail')
  expect((await field.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await field.fill('e2e-client-secret')
  await gmail.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => bodies).toEqual([{ client_secret: 'e2e-client-secret' }])
  await expect(gmail.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
})
