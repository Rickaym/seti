import { generateKeyPairSync } from 'node:crypto'
import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from '@playwright/test'
import type { DevicePaired, Envelope, PairingCode } from '@seti/shared'
import { LOCAL_TOKENS } from './env.js'
import { expect, unique } from './fixtures.js'
import { notices, phoneLayout, showNotices } from './request-notices.js'

const WINDOWS_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0'

/** Signs a browser context in with the local token, so its pages carry only the session cookie. */
export async function signInWithToken(request: APIRequestContext, baseURL: string): Promise<void> {
  const res = await request.post('/api/local-session', {
    data: { token: LOCAL_TOKENS.user },
    headers: { origin: baseURL },
  })
  expect(res.ok(), await res.text()).toBe(true)
}

/** Another browser signed in with the local token, as another device would be. */
export async function otherBrowser(
  browser: Browser,
  baseURL: string,
  userAgent = WINDOWS_FIREFOX,
): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL, userAgent })
  await signInWithToken(context.request, baseURL)
  return context
}

/** The status the API answers a browser with now: 200 while signed in, 401 once signed out. */
export const apiStatus = async (context: BrowserContext): Promise<number> =>
  (await context.request.get('/api/system')).status()

/** The Sessions card of the sign-in settings. */
export const sessionsCard = (page: Page): Locator => page.getByRole('main').getByRole('region', { name: 'Sessions' })

/** A device paired through the API, as the Android app pairs; `remove` revokes it again. */
export interface PairedDevice {
  name: string
  remove: () => Promise<void>
}

export async function pairDevice(request: APIRequestContext, baseURL: string): Promise<PairedDevice> {
  const made = await request.post('/api/devices/pairing', { data: {}, headers: { origin: baseURL } })
  expect(made.ok(), await made.text()).toBe(true)
  const { code } = ((await made.json()) as Envelope<PairingCode>).data
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey
  const name = unique('Tablet')
  const public_key = key.export({ type: 'spki', format: 'der' }).toString('base64url')
  const paired = await request.post('/api/devices/pair', {
    data: { code, name, platform: 'android', public_key },
    headers: { origin: baseURL },
  })
  expect(paired.ok(), await paired.text()).toBe(true)
  const { device_id } = ((await paired.json()) as Envelope<DevicePaired>).data
  const remove = async () => {
    const res = await request.delete(`/api/devices/${device_id}`, { headers: { origin: baseURL } })
    expect(res.ok(), await res.text()).toBe(true)
  }
  return { name, remove }
}

/** Where the page keeps the newest notice of its first read; older notices never show. */
export const NOTICE_BASELINE_KEY = 'seti.signin-notices.after'

/**
 * Opens `path`, or reloads the page without one, and waits for its first read of the notices and
 * the baseline it stores, so a notice made right after counts as new.
 */
export async function loadWithNotices(page: Page, path?: string): Promise<void> {
  const read = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/auth/notices')
  await (path === undefined ? page.reload() : page.goto(path))
  expect((await read).ok()).toBe(true)
  await expect.poll(async () => page.evaluate((key) => localStorage.getItem(key), NOTICE_BASELINE_KEY)).not.toBeNull()
}

/** The sign-in notice about `text`, opening the phone's sheet first. */
export async function signInNotice(page: Page, text: string): Promise<Locator> {
  await showNotices(page)
  const layer = phoneLayout(page) ? page.getByRole('dialog', { name: 'Notifications' }) : notices(page)
  return layer.getByRole('region', { name: 'Sign-in' }).filter({ hasText: text })
}
