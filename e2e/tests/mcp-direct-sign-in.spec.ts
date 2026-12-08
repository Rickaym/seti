import { startFakeOAuth, storedSignIn } from './support/fake-oauth.js'
import { expect, test, unique } from './support/fixtures.js'
import {
  DIRECT_ENV,
  mockOwnClient,
  PUBLIC_ORIGIN,
  routePublicOrigin,
  SIGN_IN_TTL_MS,
  START_TIMEOUT_MS,
  waitForSignIn,
} from './support/mcp-direct.js'
import { serverRow } from './support/mcp-sign-in.js'

test.use({ serverEnv: DIRECT_ENV })

const CALLBACK = `${PUBLIC_ORIGIN}/api/mcp/auth/callback`

test('a sign-in registers Seti and returns to it, with nothing to paste', async ({ page, request, baseURL }) => {
  test.setTimeout(240_000)
  const name = unique('e2e-direct')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'approve' })
  try {
    await waitForSignIn(request, provider, 'required')
    await routePublicOrigin(page, baseURL ?? '')
    await page.goto('/#settings/mcp')
    await serverRow(page, name).getByRole('button', { name: 'Sign in', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('It sends you straight back to Seti, with nothing to paste.')).toBeVisible({
      timeout: START_TIMEOUT_MS,
    })
    await expect(dialog.getByLabel('Callback address')).toHaveCount(0)
    await dialog.getByRole('link', { name: 'Sign in' }).click()
    await page.getByRole('link', { name: 'Approve' }).click()

    await expect(page.getByRole('heading', { name: `Signed in to ${name}` })).toBeVisible()
    expect(page.url()).toMatch(/\/api\/mcp\/auth\/callback\?result=[\w-]+$/)
    expect(page.url()).not.toContain('code=')
    const registration = provider.seen.find((seen) => seen.path === '/register')
    expect(JSON.parse(registration?.body ?? '{}')).toMatchObject({ redirect_uris: [CALLBACK] })
    expect(storedSignIn(name)).toMatchObject({
      accessToken: 'e2e-access',
      clientId: 'e2e-client',
      redirectUri: CALLBACK,
    })

    await expect(page).toHaveURL(/#settings\/mcp$/)
    await waitForSignIn(request, provider, 'none')
  } finally {
    await provider.close()
  }
})

test('a state Seti never issued shows a plain failure and changes nothing', async ({ page }) => {
  const name = unique('e2e-forged')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'approve' })
  try {
    await page.goto('/api/mcp/auth/callback?code=e2e-code&state=forged-state')
    await expect(page.getByRole('heading', { name: 'Sign-in not finished' })).toBeVisible()
    await expect(page.getByText('This sign-in link is not one Seti is waiting for')).toBeVisible()
    expect(page.url()).not.toContain('code=')
    expect(provider.seen.some((seen) => seen.path === '/token')).toBe(false)
    expect(storedSignIn(name)?.accessToken ?? '').toBe('')
  } finally {
    await provider.close()
  }
})

test('a callback after the sign-in expired shows a plain failure and stores nothing', async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(240_000)
  const name = unique('e2e-expired')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'hold' })
  try {
    await waitForSignIn(request, provider, 'required')
    await routePublicOrigin(page, baseURL ?? '')
    await page.goto('/#settings/mcp')
    await serverRow(page, name).getByRole('button', { name: 'Sign in', exact: true }).click()
    const link = page.getByRole('dialog').getByRole('link', { name: 'Sign in' })
    await expect(link).toBeVisible({ timeout: START_TIMEOUT_MS })
    await link.click()
    await expect(page.getByRole('heading', { name: 'Approve e2e access' })).toBeVisible()
    const authorize = provider.seen.find((seen) => seen.path === '/authorize')
    const state = authorize?.query.get('state') ?? ''
    expect(state).not.toBe('')
    const issuedAt = authorize?.at ?? Date.now()

    await expect
      .poll(() => Date.now() - issuedAt, { timeout: SIGN_IN_TTL_MS * 2, intervals: [500] })
      .toBeGreaterThan(SIGN_IN_TTL_MS + 500)
    await page.goto(`${CALLBACK}?code=e2e-code&state=${state}`)
    await expect(page.getByRole('heading', { name: 'Sign-in not finished' })).toBeVisible()
    await expect(page.getByText('This sign-in took longer than 10 minutes and expired')).toBeVisible()
    expect(provider.seen.some((seen) => seen.path === '/token')).toBe(false)
    expect(storedSignIn(name)?.accessToken ?? '').toBe('')
  } finally {
    await provider.close()
  }
})

test('a server that registers only local addresses keeps the paste box and says why', async ({ page, request }) => {
  test.setTimeout(240_000)
  const name = unique('e2e-loopback')
  const provider = await startFakeOAuth(name, { registration: 'loopback-only', authorize: 'approve' })
  try {
    await waitForSignIn(request, provider, 'required')
    await page.goto('/#settings/mcp')
    await serverRow(page, name).getByRole('button', { name: 'Sign in', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/refused to register Seti's address \(invalid_redirect_uri\)/)).toBeVisible({
      timeout: START_TIMEOUT_MS,
    })
    await expect(dialog.getByLabel('Callback address')).toBeVisible()
    await page.keyboard.press('Escape')
  } finally {
    await provider.close()
  }
})

test('a server with its own OAuth client shows the redirect URI to add at its provider', async ({ page }) => {
  await mockOwnClient(page, CALLBACK)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Redirect URI')).toBeVisible()
  await expect(gmail.getByText(CALLBACK)).toBeVisible()
  await expect(gmail.getByRole('button', { name: 'Copy redirect uri' })).toBeVisible()
})

test('without an address of its own the card says what to set', async ({ page }) => {
  await mockOwnClient(page, null)
  await page.goto('/#settings/mcp')
  await expect(serverRow(page, 'gmail').getByText('Set SETI_PUBLIC_URL')).toBeVisible()
})
