import type { Page, Route } from '@playwright/test'
import type { CredentialProfile, CredentialsOverview, GitHubAppInput, ProfileGitHubApp } from '@seti/shared'
import { expect } from './fixtures.js'

export const APP_CLIENT_ID = 'Iv23liE2eFakeApp01'
export const BAD_CLIENT_ID = 'Iv23liE2eRefused01'
const APP_URL = '**/api/credentials/profiles/default/github-app'

const pemLine = (tag: string) => ['-----', tag, ' RSA PRIVATE', ' KEY-----'].join('')

/** A key file shaped like GitHub's; never a real key, and it never reaches the server. */
export const FAKE_KEY = [
  pemLine('BEGIN'),
  ...Array.from({ length: 6 }, () => 'E2eFakeKeyBody9'.repeat(4)),
  pemLine('END'),
]
  .join('\n')
  .concat('\n')

/** A line of the fake key's body, which must never show on the page. */
const KEY_BODY = 'E2eFakeKeyBody9E2eFakeKeyBody9'

const NOW = new Date().toISOString()

export const CHECKING: ProfileGitHubApp = {
  client_id: APP_CLIENT_ID,
  name: null,
  bot: null,
  owners: [],
  permissions: {},
  error: null,
  checked_at: null,
  updated_at: NOW,
}

export const SHOWN: ProfileGitHubApp = {
  ...CHECKING,
  name: 'E2E Helper',
  bot: 'e2e-helper[bot]',
  owners: ['e2e-org', 'e2e-user'],
  permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' },
  checked_at: NOW,
}

export const REFUSED = 'GitHub refused the key: A JSON web token could not be decoded'

/**
 * Stands in for GitHub behind the control plane: the GitHub App routes and the credentials list
 * answer from a script, so no request leaves for api.github.com.
 */
export async function fakeGitHubApp(page: Page) {
  const fake = {
    /** What the next read shows for Default's App. */
    app: null as ProfileGitHubApp | null,
    /** What a Test answers with. */
    tested: SHOWN,
    /** Bodies the page sent to set the App. */
    sent: [] as GitHubAppInput[],
  }
  const withApp = (profile: CredentialProfile, app: ProfileGitHubApp | null): CredentialProfile => ({
    ...profile,
    github: { ...profile.github, app },
  })
  const real = async () => {
    const response = await page.request.get('/api/credentials')
    return ((await response.json()) as { data: CredentialsOverview }).data
  }
  const answer = async (route: Route) => {
    const profile = (await real()).profiles.find((entry) => entry.builtin)
    if (profile === undefined) {
      throw new Error('no Default credential')
    }
    await route.fulfill({ json: { data: withApp(profile, fake.app), meta: {} } })
  }
  await page.route('**/api/credentials', async (route) => {
    const overview = await real()
    const profiles = overview.profiles.map((entry) => (entry.builtin ? withApp(entry, fake.app) : entry))
    await route.fulfill({ json: { data: { ...overview, profiles }, meta: {} } })
  })
  await page.route(APP_URL, async (route) => {
    const request = route.request()
    if (request.method() === 'PUT') {
      const body = request.postDataJSON() as GitHubAppInput
      fake.sent.push(body)
      if (body.client_id === BAD_CLIENT_ID) {
        await route.fulfill({ status: 400, json: { error: { title: 'Bad request', detail: REFUSED } } })
        return
      }
      fake.app = SHOWN
    } else {
      fake.app = null
    }
    await answer(route)
  })
  await page.route(`${APP_URL}/test`, async (route) => {
    fake.app = fake.tested
    await answer(route)
  })
  return fake
}

/** No field holds the key and no text shows it, whatever the page's markup. */
export async function expectNoKey(page: Page): Promise<void> {
  const held = await page.evaluate(
    (body) =>
      [...document.querySelectorAll('input, textarea')].some((field) =>
        field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value.includes(body) : false,
      ) || document.body.innerText.includes(body),
    KEY_BODY,
  )
  expect(held).toBe(false)
  expect(await page.content()).not.toContain(KEY_BODY)
}
