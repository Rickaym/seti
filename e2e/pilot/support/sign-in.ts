import type { Page } from '@playwright/test'
import type { Stack } from './stack.js'

const SIGNED_IN_MS = 30_000

const signedIn = async (page: Page) =>
  page.evaluate(async () => {
    const answer = await fetch('/api/auth')
    const body = (await answer.json()) as { data?: { signed_in?: boolean } }
    return body.data?.signed_in === true
  })

/**
 * Gives the page a software passkey authenticator: a P-256 key, user present and verified, no
 * attestation. Chrome on Android has no DevTools WebAuthn domain for a virtual authenticator.
 */
function installAuthenticator(): void {
  const head = (major: number, n: number): number[] => {
    if (n < 24) {
      return [(major << 5) | n]
    }
    return n < 256 ? [(major << 5) | 24, n] : [(major << 5) | 25, n >> 8, n & 255]
  }
  const cbor = (value: unknown): number[] => {
    if (typeof value === 'number') {
      return value >= 0 ? head(0, value) : head(1, -1 - value)
    }
    if (typeof value === 'string') {
      const bytes = [...new TextEncoder().encode(value)]
      return [...head(3, bytes.length), ...bytes]
    }
    if (value instanceof Uint8Array) {
      return [...head(2, value.length), ...value]
    }
    const entries = [...(value as Map<unknown, unknown>).entries()]
    return [...head(5, entries.length), ...entries.flatMap(([key, item]) => [...cbor(key), ...cbor(item)])]
  }
  const b64url = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '')
  navigator.credentials.create = async (options) => {
    const publicKey = options?.publicKey
    if (publicKey === undefined) {
      return null
    }
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
    const point = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
    const id = crypto.getRandomValues(new Uint8Array(32))
    const rpId = new TextEncoder().encode(publicKey.rp.id ?? location.hostname)
    const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', rpId))
    const cose = cbor(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, point.slice(1, 33)],
        [-3, point.slice(33, 65)],
      ]),
    )
    const flags = 0x01 | 0x04 | 0x40
    const authData = new Uint8Array([
      ...rpHash,
      flags,
      0,
      0,
      0,
      0,
      ...new Array<number>(16).fill(0),
      0,
      32,
      ...id,
      ...cose,
    ])
    const challenge = b64url(new Uint8Array(publicKey.challenge as ArrayBuffer))
    const clientData = JSON.stringify({
      type: 'webauthn.create',
      challenge,
      origin: location.origin,
      crossOrigin: false,
    })
    const attestation = cbor(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    )
    const credential = {
      id: b64url(id),
      rawId: id.buffer,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response: {
        clientDataJSON: new TextEncoder().encode(clientData).buffer,
        attestationObject: new Uint8Array(attestation).buffer,
        getTransports: () => ['internal'],
      },
      getClientExtensionResults: () => ({ credProps: { rk: true } }),
    }
    return credential
  }
}

/**
 * Signs the page in on the public host as a fresh install's owner does: a setup code made on the
 * host, entered on the sign-in page, enrolls a passkey and starts a session.
 */
export async function signInWithSetupCode(page: Page, stack: Stack): Promise<void> {
  if (await signedIn(page)) {
    return
  }
  await page.evaluate(installAuthenticator)
  const code = page.getByLabel('Setup code')
  if (!(await code.isVisible())) {
    await page.getByRole('button', { name: 'Setup code' }).click()
  }
  await code.fill(stack.setupCode())
  await page.getByRole('button', { name: 'Add passkey' }).click()
  const until = Date.now() + SIGNED_IN_MS
  while (!(await signedIn(page))) {
    if (Date.now() > until) {
      const alert = await page
        .getByRole('alert')
        .textContent({ timeout: 1000 })
        .catch(() => null)
      throw new Error(`the setup code signed nothing in: ${alert ?? 'no message on the page'}`)
    }
    await page.waitForTimeout(500)
  }
}
