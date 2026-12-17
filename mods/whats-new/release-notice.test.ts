import type { ChangelogStatus, ModRouteHandler, ServerModApi, SetiUpdate } from '@seti/mod-api'
import { describe, expect, it } from 'vitest'
import { noticeText, releaseNotice, type WhatsNewStatus } from './release-notice.js'
import { whatsNewServer } from './server.js'

const release = (version: string, upgrade: string[] = []): SetiUpdate => ({
  state: 'available',
  branch: 'main',
  latest: null,
  behind: null,
  notable: null,
  checked_at: '2026-12-17T10:00:00.000Z',
  error: null,
  command: 'seti upgrade',
  release: {
    version,
    url: `https://releases.test/owner/seti/releases/tag/v${version}`,
    notes: [{ version, upgrade_notes: upgrade, changes: [{ title: 'Features', items: ['a'] }] }],
  },
})

describe('the newer release notice', () => {
  it('shows for an available release until that version is dismissed', () => {
    expect(releaseNotice(release('0.4.0'), null)).toEqual({ version: '0.4.0', upgradeNotes: false })
    expect(releaseNotice(release('0.4.0'), '0.4.0')).toBeNull()
    expect(releaseNotice(release('0.5.0'), '0.4.0')).toEqual({ version: '0.5.0', upgradeNotes: false })
  })

  it('says when the release has upgrade notes', () => {
    const notice = releaseNotice(release('0.4.0', ['Re-pair the phone app.']), null)
    expect(notice).toEqual({ version: '0.4.0', upgradeNotes: true })
    expect(noticeText(notice ?? { version: '', upgradeNotes: false })).toBe(
      'Seti 0.4.0 is available and has upgrade notes',
    )
  })

  it('stays away for a clone, a current install and a check that could not tell', () => {
    expect(releaseNotice(null, null)).toBeNull()
    expect(releaseNotice({ ...release('0.4.0'), state: 'current' }, null)).toBeNull()
    expect(releaseNotice({ ...release('0.4.0'), release: null }, null)).toBeNull()
  })
})

const STATUS: ChangelogStatus = { version: null, unseen: 0, update: null }

/** The mod's server half on a fake API, with its storage in a map. */
async function startServer() {
  const routes = new Map<string, ModRouteHandler>()
  const store = new Map<string, unknown>()
  const api = {
    storage: {
      get: async (key: string) => Promise.resolve(store.get(key)),
      set: async (key: string, value: unknown) => {
        store.set(key, value)
        return Promise.resolve()
      },
    },
    version: { status: async () => Promise.resolve(STATUS), start: async () => Promise.resolve() },
    route: (method: string, path: string, handler: ModRouteHandler) => {
      routes.set(`${method} ${path}`, handler)
      return () => undefined
    },
  } as unknown as ServerModApi
  await whatsNewServer.server(api)
  const call = async (key: string, body: unknown = null) => {
    const handler = routes.get(key)
    if (handler === undefined) {
      throw new Error(`No route ${key}`)
    }
    return handler({ params: {}, query: {}, body, caller: { source: 'user', agent: null } })
  }
  return { call }
}

describe('dismissing the notice', () => {
  it('keeps the dismissed version per user and names it in the status', async () => {
    const { call } = await startServer()
    expect(((await call('GET /status')).body as WhatsNewStatus).dismissed_release).toBeNull()
    const dismissed = await call('POST /dismiss', { version: '0.4.0' })
    expect((dismissed.body as WhatsNewStatus).dismissed_release).toBe('0.4.0')
    expect(((await call('GET /status')).body as WhatsNewStatus).dismissed_release).toBe('0.4.0')
  })

  it('refuses anything but an X.Y.Z version', async () => {
    const { call } = await startServer()
    for (const version of ['latest', '0.4', '0.4.0-rc.1', 4, null]) {
      expect((await call('POST /dismiss', { version })).status).toBe(400)
    }
    expect(((await call('GET /status')).body as WhatsNewStatus).dismissed_release).toBeNull()
  })
})
