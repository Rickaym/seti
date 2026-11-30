import { expect, test } from './support/fixtures.js'
import { mockMissingSecret, serverRow } from './support/mcp-sign-in.js'

test('a server missing its client secret asks for it before any sign-in, then offers the sign-in', async ({ page }) => {
  const bodies = await mockMissingSecret(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Client secret missing.')).toBeVisible()
  await expect(gmail.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)
  const save = gmail.getByRole('button', { name: 'Save' })
  await expect(save).toBeDisabled()

  const field = gmail.getByLabel('Client secret for gmail')
  await expect(field).toHaveAttribute('type', 'password')
  await field.fill('e2e-client-secret')
  await save.click()
  await expect(page.getByText('Stored the client secret of gmail; sign in now')).toBeVisible()
  expect(bodies).toEqual([{ client_secret: 'e2e-client-secret' }])
  await expect(gmail.getByText('Client secret missing.')).toHaveCount(0)
  await expect(gmail.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
})
