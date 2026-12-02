import { expect, test } from './support/fixtures.js'
import { mockShortSignIn, serverRow } from './support/mcp-sign-in.js'

test('a Google sign-in without a refresh token says it lasts an hour and offers a new sign-in', async ({ page }) => {
  const started = await mockShortSignIn(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Signed in for one hour: Google gave no long-lived sign-in.')).toBeVisible()
  await gmail.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect.poll(() => started).toEqual(['gmail'])
})
