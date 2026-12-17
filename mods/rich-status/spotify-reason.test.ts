import { describe, expect, it } from 'vitest'
import { NEEDS_PREMIUM, NOT_LISTED, reasonOf, SIGNED_OUT } from './spotify-reason.js'
import { listeningReader } from './spotify.js'

describe('why Spotify could not be read', () => {
  it.each<[string, { status: number | null; answered: number | null; hint: string | null }, string]>([
    ['an account the app does not list', { status: 502, answered: 403, hint: 'not-registered' }, NOT_LISTED],
    ['an account without Premium', { status: 502, answered: 403, hint: 'premium' }, NEEDS_PREMIUM],
    [
      'another refusal of the account',
      { status: 502, answered: 403, hint: null },
      'Spotify refused this account; check User Management in your Spotify app, and Premium',
    ],
    [
      'a failing Spotify',
      { status: 502, answered: 503, hint: null },
      'Spotify is not answering properly; Seti tries again shortly',
    ],
    ['no sign-in, or a lapsed one', { status: 409, answered: null, hint: null }, SIGNED_OUT],
    [
      'an address Seti refused',
      { status: 403, answered: null, hint: null },
      'Seti refused the address the mod asked for; please report this',
    ],
    [
      'a slow answer',
      { status: 504, answered: null, hint: null },
      'Spotify did not answer in time; Seti tries again shortly',
    ],
    ['anything else', { status: null, answered: null, hint: null }, 'Spotify could not be read'],
  ])('names %s with what to do', (_what, failure, reason) => {
    expect(reasonOf(failure)).toBe(reason)
  })

  it('reads nothing playing as connected and healthy, never as an error', async () => {
    const reader = listeningReader({
      read: async () => Promise.resolve({ ok: true as const, playing: null }),
      image: async () => Promise.resolve(null),
    })
    expect(await reader.listening(Date.now())).toBeNull()
    expect(reader.status(true)).toMatchObject({ state: 'ok', error: null, note: 'Nothing playing' })
  })

  it('shows the reason on the row when Spotify refuses the account', async () => {
    const reader = listeningReader({
      read: async () =>
        Promise.resolve({ ok: false as const, status: 502, answered: 403, hint: 'not-registered', retryMs: null }),
      image: async () => Promise.resolve(null),
    })
    await reader.listening(Date.now())
    expect(reader.status(true)).toMatchObject({ state: 'error', error: NOT_LISTED })
  })
})
