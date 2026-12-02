import { expect, test } from './support/fixtures.js'
import { mockShortSignIn, serverRow } from './support/mcp-sign-in.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('a phone shows a one-hour Google sign-in on the card with a sign-in it can tap', async ({ page }) => {
  const started = await mockShortSignIn(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Signed in for one hour: Google gave no long-lived sign-in.')).toBeVisible()
  await expectFitsPhone(page, 'MCP short sign-in')
  const signIn = gmail.getByRole('button', { name: 'Sign in', exact: true })
  expect((await signIn.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await signIn.tap()
  await expect.poll(() => started).toEqual(['gmail'])
})
