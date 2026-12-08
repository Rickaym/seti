import { startFakeOAuth, storedSignIn } from './support/fake-oauth.js'
import { expect, test, unique } from './support/fixtures.js'
import {
  DIRECT_ENV,
  mockOwnClient,
  PUBLIC_ORIGIN,
  routePublicOrigin,
  START_TIMEOUT_MS,
  waitForSignIn,
} from './support/mcp-direct.js'
import { serverRow } from './support/mcp-sign-in.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ serverEnv: DIRECT_ENV })

test('on a phone a sign-in returns to Seti in the same tab, with nothing to paste', async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(240_000)
  const name = unique('e2e-phone')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'approve' })
  try {
    await waitForSignIn(request, provider, 'required')
    await routePublicOrigin(page, baseURL ?? '')
    await page.goto('/#settings/mcp')
    await serverRow(page, name).getByRole('button', { name: 'Sign in', exact: true }).click()
    const link = page.getByRole('dialog').getByRole('link', { name: 'Sign in' })
    await expect(link).toBeVisible({ timeout: START_TIMEOUT_MS })
    await expectFitsPhone(page, 'MCP direct sign-in dialog')
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await link.click()
    await page.getByRole('link', { name: 'Approve' }).click()

    await expect(page.getByRole('heading', { name: `Signed in to ${name}` })).toBeVisible()
    expect(page.url()).not.toContain('code=')
    await expect(page.getByRole('link', { name: 'Back to Seti' })).toBeVisible()
    expect(storedSignIn(name)).toMatchObject({ accessToken: 'e2e-access' })
    await expect(page).toHaveURL(/#settings\/mcp$/)
  } finally {
    await provider.close()
  }
})

test('on a phone the card of a server with its own client shows the redirect URI to copy', async ({ page }) => {
  await mockOwnClient(page, `${PUBLIC_ORIGIN}/api/mcp/auth/callback`)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Redirect URI')).toBeVisible()
  await expectFitsPhone(page, 'MCP redirect URI')
  const copy = gmail.getByRole('button', { name: 'Copy redirect uri' })
  expect((await copy.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
})
