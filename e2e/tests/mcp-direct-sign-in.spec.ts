import { startFakeOAuth, storedSignIn } from './support/fake-oauth.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import {
  DIRECT_ENV,
  mockCallbackAddress,
  mockOwnClient,
  PUBLIC_ORIGIN,
  REFUSED_ADDRESS,
  SIGN_IN_TTL_MS,
  START_TIMEOUT_MS,
  waitForSignIn,
} from './support/mcp-direct.js'
import { serverRow } from './support/mcp-sign-in.js'
import { ownerContext } from './support/render-shares.js'

test.use({ serverEnv: DIRECT_ENV })

const callbackOn = (origin: string) => `${origin}/api/mcp/auth/callback`

test('a sign-in comes back to the address Seti is open on, not its other public address', async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(240_000)
  const name = unique('e2e-direct')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'approve', host: 'localhost' })
  const context = await ownerContext(browser, baseURL ?? '')
  const page = await context.newPage()
  const callback = callbackOn(baseURL ?? '')
  try {
    await waitForSignIn(request, provider, 'required')
    await page.goto('/#settings/mcp')
    await serverRow(page, name).getByRole('button', { name: 'Sign in', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('It sends you straight back to Seti, with nothing to paste.')).toBeVisible({
      timeout: START_TIMEOUT_MS,
    })
    await expect(dialog.getByLabel('Callback address')).toHaveCount(0)
    await dialog.getByRole('link', { name: 'Sign in' }).click()
    const pages: string[] = []
    page.on('response', (response) => {
      if (response.request().isNavigationRequest()) {
        pages.push(response.url())
      }
    })
    await page.getByRole('link', { name: 'Approve' }).click()

    await expect(toasts(page).filter({ hasText: `Signed in to ${name}` })).toBeVisible()
    expect(new URL(page.url()).search).toBe('')
    await expect(page).toHaveURL(/\/#settings\/mcp$/)
    expect(pages.some((seen) => new URL(seen).searchParams.has('result'))).toBe(false)
    expect(pages.some((seen) => seen.includes('code='))).toBe(true)
    const registration = provider.seen.find((seen) => seen.path === '/register')
    expect(JSON.parse(registration?.body ?? '{}')).toMatchObject({ redirect_uris: [callback] })
    expect(callback).not.toContain(PUBLIC_ORIGIN)
    expect(storedSignIn(name)).toMatchObject({
      accessToken: 'e2e-access',
      clientId: 'e2e-client',
      redirectUri: callback,
    })

    await waitForSignIn(request, provider, 'none')

    await page.reload()
    await expect(serverRow(page, name)).toBeVisible()
    await expect(toasts(page).filter({ hasText: `Signed in to ${name}` })).toHaveCount(0)
  } finally {
    await context.close()
    await provider.close()
  }
})

test.describe('a crafted link', () => {
  test.use({ allowedHttpStatuses: [404] })

  test('back into Seti shows no sign-in notice and leaves the address clean', async ({ page }) => {
    const answered = page.waitForResponse((response) => response.url().includes('/api/mcp/auth/result/'))
    await page.goto(`/?signed_in=${'a'.repeat(43)}#settings/mcp`)
    expect((await answered).status()).toBe(404)
    await expect(page).toHaveURL(/\/#settings\/mcp$/)
    await expect(appHeader(page)).toBeVisible()
    await expect(toasts(page).filter({ hasText: 'Signed in' })).toHaveCount(0)
  })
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

test('a callback after the sign-in expired shows a plain failure and stores nothing', async ({ page, request }) => {
  test.setTimeout(240_000)
  const name = unique('e2e-expired')
  const provider = await startFakeOAuth(name, { registration: 'any', authorize: 'hold' })
  try {
    await waitForSignIn(request, provider, 'required')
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
    await page.goto(`/api/mcp/auth/callback?code=e2e-code&state=${state}`)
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

test('a server with its own OAuth client shows the redirect URI of the address Seti is open on', async ({
  page,
  baseURL,
}) => {
  await mockOwnClient(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Redirect URI')).toBeVisible()
  await expect(gmail.getByText(callbackOn(baseURL ?? ''))).toBeVisible()
  await expect(gmail.getByRole('button', { name: 'Copy redirect uri' })).toBeVisible()
})

test('a server with its own OAuth client says where to open Seti when this address cannot take it', async ({
  page,
}) => {
  await mockOwnClient(page)
  await mockCallbackAddress(page, REFUSED_ADDRESS)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText(REFUSED_ADDRESS.refusal ?? '')).toBeVisible()
  await expect(gmail.getByText('http://seti.localhost:3006/api/mcp/auth/callback')).toHaveCount(0)
  await expect(gmail.getByRole('button', { name: 'Copy redirect uri' })).toHaveCount(0)
})
