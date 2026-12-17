import { startFakeOAuth, storedSignIn } from './support/fake-oauth.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import {
  DIRECT_ENV,
  mockCallbackAddress,
  mockOwnClient,
  REFUSED_ADDRESS,
  START_TIMEOUT_MS,
  waitForSignIn,
} from './support/mcp-direct.js'
import { serverRow } from './support/mcp-sign-in.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ serverEnv: DIRECT_ENV })

test('on a phone a sign-in returns straight to where it started, with a notice and nothing to paste', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000)
  const name = unique('e2e-phone')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'approve' })
  try {
    await waitForSignIn(request, provider, 'required')
    await page.goto('/#settings/mcp')
    await serverRow(page, name).getByRole('button', { name: 'Sign in', exact: true }).click()
    const link = page.getByRole('dialog').getByRole('link', { name: 'Sign in' })
    await expect(link).toBeVisible({ timeout: START_TIMEOUT_MS })
    await expectFitsPhone(page, 'MCP direct sign-in dialog')
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await link.click()
    await page.getByRole('link', { name: 'Approve' }).click()

    await expect(toasts(page).filter({ hasText: `Signed in to ${name}` })).toBeVisible()
    await expect(page).toHaveURL(/\/#settings\/mcp$/)
    expect(new URL(page.url()).search).toBe('')
    await expect(page.getByRole('link', { name: 'Back to Seti' })).toHaveCount(0)
    expect(storedSignIn(name)).toMatchObject({ accessToken: 'e2e-access' })
    await expectFitsPhone(page, 'MCP servers after a sign-in')
  } finally {
    await provider.close()
  }
})

test('on a phone the card of a server with its own client shows the redirect URI to copy', async ({
  page,
  baseURL,
}) => {
  await mockOwnClient(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Redirect URI')).toBeVisible()
  await expect(gmail.getByText(`${baseURL ?? ''}/api/mcp/auth/callback`)).toBeVisible()
  await expectFitsPhone(page, 'MCP redirect URI')
  const copy = gmail.getByRole('button', { name: 'Copy redirect uri' })
  expect((await copy.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
})

test('on a phone the card says where to open Seti when this address cannot take the sign-in', async ({ page }) => {
  await mockOwnClient(page)
  await mockCallbackAddress(page, REFUSED_ADDRESS)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText(REFUSED_ADDRESS.refusal ?? '')).toBeVisible()
  await expect(gmail.getByRole('button', { name: 'Copy redirect uri' })).toHaveCount(0)
  await expectFitsPhone(page, 'MCP redirect refusal')
})

test('on a phone a sign-in the provider refuses shows why, with Back to Seti to where it started', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000)
  const name = unique('e2e-phone-denied')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'approve' })
  try {
    await waitForSignIn(request, provider, 'required')
    await page.goto('/#settings/mcp')
    await serverRow(page, name).getByRole('button', { name: 'Sign in', exact: true }).click()
    const link = page.getByRole('dialog').getByRole('link', { name: 'Sign in' })
    await expect(link).toBeVisible({ timeout: START_TIMEOUT_MS })
    await link.click()
    await page.getByRole('link', { name: 'Deny' }).click()

    await expect(page.getByRole('heading', { name: 'Sign-in not finished' })).toBeVisible()
    await expect(page.getByText(`${name} did not approve the sign-in (access_denied).`)).toBeVisible()
    expect(page.url()).not.toContain('error=')
    await expectFitsPhone(page, 'the sign-in failure page')
    await page.getByRole('link', { name: 'Back to Seti' }).tap()
    await expect(page).toHaveURL(/\/#settings\/mcp$/)
    await expect(serverRow(page, name)).toBeVisible()
    expect(storedSignIn(name)?.accessToken ?? '').toBe('')
  } finally {
    await provider.close()
  }
})
