import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import type { APIRequestContext, BrowserContext, Page, Route } from '@playwright/test'
import { STEP_UP_REFUSAL, type AuthNotice, type Envelope, type PasskeyInfo } from '@seti/shared'
import { LOCAL_TOKENS, USER_HEADERS } from './env.js'
import { expect } from './fixtures.js'
import { onLocalhost, virtualAuthenticator } from './setup-code.js'
import { NOTICE_BASELINE_KEY } from './sign-in-sessions.js'

/**
 * Signs the page in with a new passkey on localhost, as step-up needs a passkey session: the
 * local token adds the passkey, then the page signs in with it. Returns the page's origin.
 */
export async function passkeySession(context: BrowserContext, page: Page, baseURL: string): Promise<string> {
  await virtualAuthenticator(context, page)
  const home = onLocalhost(baseURL)
  const local = await context.request.post(`${home}/api/local-session`, {
    data: { token: LOCAL_TOKENS.user },
    headers: { origin: home },
  })
  expect(local.ok(), await local.text()).toBe(true)
  const before = (await passkeysOf(context.request, home)).length
  await page.goto(`${home}/#settings/signin`)
  const passkeys = page.getByRole('main').getByRole('region', { name: 'Passkeys' })
  await passkeys.getByRole('button', { name: 'Add' }).click()
  await expect(passkeys.getByTestId('passkey')).toHaveCount(before + 1)
  await page.evaluate(
    ([key, newest]) => {
      localStorage.setItem(key, newest)
    },
    [NOTICE_BASELINE_KEY, String(await newestNotice(context.request, home))] as const,
  )
  await context.clearCookies()
  await page.reload()
  await page.getByRole('button', { name: 'Passkey' }).click()
  await expect(passkeys).toBeVisible()
  return home
}

/** The newest sign-in notice, so the local sign-in that set the test up raises none later. */
async function newestNotice(request: APIRequestContext, home: string): Promise<number> {
  const res = await request.get(`${home}/api/auth/notices`, { headers: USER_HEADERS })
  const { data } = (await res.json()) as Envelope<AuthNotice[]>
  return Math.max(0, ...data.map((notice) => Number(notice.id)))
}

async function passkeysOf(request: APIRequestContext, home: string): Promise<PasskeyInfo[]> {
  const res = await request.get(`${home}/api/auth/passkeys`, { headers: USER_HEADERS })
  return ((await res.json()) as Envelope<PasskeyInfo[]>).data
}

/**
 * Answers the first `method` call to `path` the way Seti does while Require passkey is on and
 * the session's last passkey check is old, runs `act`, and expects the page to confirm with the
 * passkey and go on. Require passkey needs a public hostname, which the e2e Seti has none of.
 */
export async function expectStepUp(page: Page, method: string, path: RegExp, act: () => Promise<void>) {
  let refused = false
  const refuseOnce = async (route: Route) => {
    if (refused || route.request().method() !== method) {
      await route.fallback()
      return
    }
    refused = true
    await route.fulfill({ status: 403, json: { error: { title: 'Forbidden', detail: STEP_UP_REFUSAL } } })
  }
  await page.route(path, refuseOnce)
  const confirmed = page.waitForResponse(
    (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/auth/step-up',
  )
  await act()
  expect((await confirmed).ok()).toBe(true)
  expect(refused).toBe(true)
  await page.unroute(path, refuseOnce)
}

/** Removes the passkey named `name` with the local token, so later specs start with none. */
export async function removePasskey(request: APIRequestContext, home: string, name: string): Promise<void> {
  for (const passkey of (await passkeysOf(request, home)).filter((each) => each.name === name)) {
    const res = await request.delete(`${home}/api/auth/passkeys/${passkey.id}`, { headers: USER_HEADERS })
    expect(res.ok(), await res.text()).toBe(true)
  }
}

/** Push turned on by a browser other than the page's; returns the label it shows under. */
export async function otherPushDevice(request: APIRequestContext, home: string): Promise<string> {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const label = `Other phone ${randomUUID().slice(0, 8)}`
  const res = await request.put(`${home}/api/notifications/devices/${randomUUID()}`, {
    headers: USER_HEADERS,
    data: {
      subscription: {
        endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
        keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
      },
      label,
    },
  })
  expect(res.ok(), await res.text()).toBe(true)
  return label
}
