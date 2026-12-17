import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type FakeReleaseServer, startFakeReleaseServer } from './release/fake-release-server.js'
import { checkRelease, cleanLine, type ReleaseFetch, type ReleaseLookup, releaseNotes } from './release-check.js'
import { checkForUpdate } from './update-check.js'

const REPO = 'https://releases.test/owner/seti'

const CHANGELOG = [
  '# Changelog',
  '',
  '## 0.5.0 - 2026-12-20',
  '',
  'Mod API 1.60.0.',
  '',
  '### Upgrade notes',
  '',
  '- Re-pair the phone app once.',
  '',
  '### Features',
  '',
  '- about: a release install says when a newer Seti is out (#40)',
  '- files: open a file from its link, and',
  '  keep its place (#41)',
  '',
  '### Fixes',
  '',
  '- chat: <img src=x onerror=alert(1)> stays text ![the map](https://tracker.example/pixel.png) (#42)',
  '',
  '## 0.4.0 - 2026-12-18',
  '',
  '### Upgrade notes',
  '',
  '- The first start migrates for about a minute.',
  '',
  '### Performance',
  '',
  '- lists: faster (#30)',
  '',
  '## 0.3.0 - 2026-12-17',
  '',
  '### Features',
  '',
  '- ssh: a host can log in with a password (#23)',
  '',
].join('\n')

let server: FakeReleaseServer
let root: string

/** Reaches the fake host over http while the check believes it talks https to releases.test. */
const viaFake: ReleaseFetch = async (url, init) =>
  fetch(url.replace('https://releases.test/owner/seti', server.repo), init)

const release = (version: string, changelog = CHANGELOG) => {
  fs.mkdirSync(path.join(root, `v${version}`), { recursive: true })
  fs.writeFileSync(path.join(root, `v${version}`, 'CHANGELOG.md'), changelog)
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-releases-'))
  release('0.3.0')
  release('0.5.0')
  server = await startFakeReleaseServer(root)
})

afterAll(async () => {
  await server.close()
})

describe('the release check', () => {
  it('finds a newer release and the notes of every release since the running one', async () => {
    const found = await checkRelease(REPO, '0.3.0', { fetch: viaFake })
    expect(found).toMatchObject({ state: 'available', error: null })
    expect(found.release?.version).toBe('0.5.0')
    expect(found.release?.url).toBe(`${REPO}/releases/tag/v0.5.0`)
    expect(found.release?.notes).toEqual([
      {
        version: '0.5.0',
        upgrade_notes: ['Re-pair the phone app once.'],
        changes: [
          {
            title: 'Features',
            items: [
              'about: a release install says when a newer Seti is out (#40)',
              'files: open a file from its link, and keep its place (#41)',
            ],
          },
          {
            title: 'Fixes',
            items: ['chat: <img src=x onerror=alert(1)> stays text the map (#42)'],
          },
        ],
      },
      {
        version: '0.4.0',
        upgrade_notes: ['The first start migrates for about a minute.'],
        changes: [{ title: 'Performance', items: ['lists: faster (#30)'] }],
      },
    ])
  })

  it('says the install is current on the latest release or a newer one', async () => {
    expect(await checkRelease(REPO, '0.5.0', { fetch: viaFake })).toEqual({
      state: 'current',
      release: { version: '0.5.0', url: `${REPO}/releases/tag/v0.5.0`, notes: [] },
      error: null,
    })
    expect((await checkRelease(REPO, '0.6.1', { fetch: viaFake })).state).toBe('current')
  })

  it('refuses a release host that is not https before sending anything', async () => {
    let sent = 0
    const counting: ReleaseFetch = async (url, init) => {
      sent += 1
      return viaFake(url, init)
    }
    const found = await checkRelease(server.repo, '0.3.0', { fetch: counting })
    expect(found).toMatchObject({ state: 'unknown', release: null })
    expect(found.error).toMatch(/https only, not at http:\/\/127\.0\.0\.1/)
    expect(sent).toBe(0)
  })

  it('refuses a redirect away from https', async () => {
    const downgrade: ReleaseFetch = async () =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: 'http://releases.test/x/releases/tag/v9.0.0' } }),
      )
    const found = await checkRelease(REPO, '0.3.0', { fetch: downgrade })
    expect(found).toMatchObject({ state: 'unknown', release: null })
    expect(found.error).toMatch(/https only/)
  })

  it('sends no credentials, cookies or redirects of its own', async () => {
    const seen: RequestInit[] = []
    const watching: ReleaseFetch = async (url, init) => {
      seen.push(init)
      return viaFake(url, init)
    }
    await checkRelease(REPO, '0.3.0', { fetch: watching })
    expect(seen).not.toHaveLength(0)
    for (const init of seen) {
      expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit' })
      expect(Object.keys(init.headers ?? {})).toEqual(['user-agent'])
    }
  })

  it('says why when the releases page names no version', async () => {
    const odd: ReleaseFetch = async () =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: '/owner/seti/releases/tag/nightly' } }))
    expect(await checkRelease(REPO, '0.3.0', { fetch: odd })).toEqual({
      state: 'unknown',
      release: null,
      error: 'The releases page named no version',
    })
    const empty = await startFakeReleaseServer(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-no-releases-')))
    try {
      const none: ReleaseFetch = async (url, init) => fetch(url.replace(REPO, empty.repo), init)
      expect((await checkRelease(REPO, '0.3.0', { fetch: none })).error).toBe('No Seti release is published yet')
    } finally {
      await empty.close()
    }
  })

  it('gives up calmly when the release host does not answer in time', async () => {
    const silent: ReleaseFetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'))
        })
      })
    expect(await checkRelease(REPO, '0.3.0', { fetch: silent, timeoutMs: 50 })).toEqual({
      state: 'unknown',
      release: null,
      error: 'The release host did not answer within 0.05 s',
    })
  })

  it('still reports the release when its changelog is too large or unreadable', async () => {
    const large = await checkRelease(REPO, '0.3.0', { fetch: viaFake, maxBytes: 200 })
    expect(large).toMatchObject({ state: 'available', release: { version: '0.5.0', notes: null } })
    const streamed: ReleaseFetch = async (url, init) => {
      if (url.endsWith('/releases/latest')) {
        return viaFake(url, init)
      }
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(64 * 1024))
        },
      })
      return Promise.resolve(new Response(body, { status: 200 }))
    }
    expect((await checkRelease(REPO, '0.3.0', { fetch: streamed })).release?.notes).toBeNull()
    const missing: ReleaseFetch = async (url, init) =>
      url.endsWith('/releases/latest') ? viaFake(url, init) : Promise.resolve(new Response('', { status: 404 }))
    expect((await checkRelease(REPO, '0.3.0', { fetch: missing })).release?.notes).toBeNull()
  })
})

describe('the changelog redirect', () => {
  const GITHUB = 'https://github.com/owner/seti'
  /* eslint-disable sonarjs/no-hardcoded-ip -- a public and a private address the lookup answers */
  const PUBLIC: ReleaseLookup = async () => Promise.resolve([{ address: '140.82.112.3' }])
  const PRIVATE: ReleaseLookup = async () => Promise.resolve([{ address: '140.82.112.3' }, { address: '10.0.0.7' }])
  /* eslint-enable sonarjs/no-hardcoded-ip -- only the two answers above */

  /** GitHub's shape: the raw file redirects to `to`, which serves the fake host's changelog. */
  const redirecting =
    (to: string, asked: string[]): ReleaseFetch =>
    async (url, init) => {
      asked.push(url)
      if (url === `${GITHUB}/releases/latest`) {
        return Promise.resolve(
          new Response(null, { status: 302, headers: { location: `${GITHUB}/releases/tag/v0.5.0` } }),
        )
      }
      if (url.startsWith(`${GITHUB}/raw/`)) {
        return Promise.resolve(new Response(null, { status: 302, headers: { location: to } }))
      }
      return fetch(`${server.repo}/raw/v0.5.0/CHANGELOG.md`, init)
    }

  it("follows the forge's own raw-file host at a public address", async () => {
    const asked: string[] = []
    const to = 'https://raw.githubusercontent.com/owner/seti/v0.5.0/CHANGELOG.md'
    const found = await checkRelease(GITHUB, '0.3.0', { fetch: redirecting(to, asked), lookup: PUBLIC })
    expect(found.release?.notes?.map((notes) => notes.version)).toEqual(['0.5.0', '0.4.0'])
    expect(asked.at(-1)).toBe(to)
  })

  it('refuses a redirect to another host, or to a private or local address, before sending it', async () => {
    for (const [to, lookup] of [
      ['https://tracker.example/owner/seti/CHANGELOG.md', PUBLIC],
      ['https://raw.githubusercontent.com/owner/seti/v0.5.0/CHANGELOG.md', PRIVATE],
      ['https://localhost/CHANGELOG.md', PUBLIC],
    ] as const) {
      const asked: string[] = []
      const found = await checkRelease(GITHUB, '0.3.0', { fetch: redirecting(to, asked), lookup })
      expect(found).toMatchObject({ state: 'available', release: { version: '0.5.0', notes: null } })
      expect(asked).not.toContain(to)
    }
  })
})

describe('the release notes', () => {
  it('lists only the releases after the running one, newest first, and keeps text as text', () => {
    expect(releaseNotes(CHANGELOG, '0.4.0', '0.5.0').map((notes) => notes.version)).toEqual(['0.5.0'])
    expect(releaseNotes(CHANGELOG, '0.5.0', '0.5.0')).toEqual([])
    expect(releaseNotes('# Changelog\n\nNothing yet.\n', '0.1.0', '0.5.0')).toEqual([])
  })

  it('reads a line as plain ASCII with images as their alt text, cut to its length', () => {
    expect(cleanLine('  a\u200b\tb ![alt](https://x.example/p.png) <b>c</b> ', 100)).toBe('a b alt <b>c</b>')
    expect(cleanLine('x'.repeat(20), 10)).toBe('xxxxxxx...')
  })

  it('leaves no image behind, however the images nest', () => {
    for (const line of [
      '![![x](y)](https://t.example/p.png)',
      '![![![a](b)](c)](https://t.example/p.png)',
      '!![x](https://t.example/p.png)',
      '![x](https://t.example/p.png',
      '![[x](y)](https://t.example/p.png)',
      '!!![x]',
    ]) {
      expect(cleanLine(line, 300)).not.toContain('![')
    }
    expect(cleanLine('![![x](y)](https://t.example/p.png)', 300)).toBe('x')
  })
})

/** A folder unpacked from release 0.3.0 whose release.json names `repository`. */
function releaseInstall(repository: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-release-install-'))
  fs.writeFileSync(
    path.join(dir, 'release.json'),
    JSON.stringify({
      version: '0.3.0',
      commit: 'a'.repeat(40),
      date: '2026-12-17T10:00:00Z',
      modApi: '1.56.0',
      schema: 1,
      repository,
    }),
  )
  return dir
}

describe('the update check of a release install', () => {
  it('asks the repository its release.json names, and says why it cannot when it is not https', async () => {
    const update = await checkForUpdate(releaseInstall(server.repo))
    expect(update).toMatchObject({ state: 'unknown', command: 'seti upgrade', release: null, behind: null })
    expect(update.error).toMatch(/https only/)
  })

  it('asks again no sooner than 15 minutes after the last check, however often it is asked', async () => {
    const dir = releaseInstall(server.repo)
    const first = await checkForUpdate(dir)
    expect(await checkForUpdate(dir)).toBe(first)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + 14 * 60_000)
      expect(await checkForUpdate(dir)).toBe(first)
      vi.setSystemTime(Date.now() + 2 * 60_000)
      expect(await checkForUpdate(dir)).not.toBe(first)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends nothing with SETI_UPDATE_CHECK=off, for a release install and a clone alike', async () => {
    vi.stubEnv('SETI_UPDATE_CHECK', 'off')
    try {
      for (const dir of [releaseInstall(REPO), fs.mkdtempSync(path.join(os.tmpdir(), 'seti-clone-'))]) {
        expect(await checkForUpdate(dir)).toMatchObject({
          state: 'unknown',
          release: null,
          error: 'Update checks are off (SETI_UPDATE_CHECK=off)',
        })
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
