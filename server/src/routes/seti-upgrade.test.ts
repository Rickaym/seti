import fs from 'node:fs'
import path from 'node:path'
import { STEP_UP_REFUSAL, type PasskeyInfo, type SetiUpdate, type SetiUpgradeStatus } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod, type AccessVerifier } from '../access.js'
import { createApp } from '../app.js'
import { SETI_HOME, type PublicAccess } from '../config.js'
import { credential } from '../credentials.js'
import { modHost } from '../mods/bundled.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { SoftAuthenticator } from '../test-authenticator.js'
import { fromDevice, pairedDevice } from '../test-device.js'
import type * as UpdateCheck from '../update-check.js'

const fake = vi.hoisted(() => ({
  running: '1.2.0',
  unavailable: null as string | null,
  active: true,
  startFails: false,
  started: [] as string[],
  update: null as SetiUpdate | null,
}))

vi.mock('../upgrade/runner.js', () => ({
  runningRelease: () => ({
    version: fake.running,
    commit: 'a'.repeat(40),
    date: '2026-12-01T00:00:00Z',
    modApi: '1.58.0',
    schema: 1,
    repository: 'https://example.com/owner/seti',
  }),
  upgradeUnavailable: () => fake.unavailable,
  startUnit: async (version: string) => {
    fake.started.push(version)
    return fake.startFails ? Promise.reject(new Error('Failed to connect to the user manager')) : Promise.resolve()
  },
  unitActive: async () => Promise.resolve(fake.active),
}))

vi.mock('../update-check.js', async (importOriginal) => {
  const actual = await importOriginal<typeof UpdateCheck>()
  return { ...actual, freshUpdate: async () => Promise.resolve(fake.update), lastUpdate: () => fake.update }
})

const ACCESS: PublicAccess = {
  hostname: 'seti.example.com',
  origin: 'https://seti.example.com',
  cloudflare: { team: 'myteam.cloudflareaccess.com', aud: 'a'.repeat(64), allowed: null },
}
const verify: AccessVerifier = async (token) =>
  token === 'good' ? Promise.resolve('me@example.com') : Promise.reject(new Error('bad token'))
const app = createApp({ access: ACCESS, verify })
const api = userApi(app, { headers: { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' } })
const LOCAL = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006', 'sec-fetch-site': 'same-origin' }
const PUBLIC = { host: ACCESS.hostname, origin: ACCESS.origin, 'sec-fetch-site': 'same-origin' }
const RUN_DIR = path.join(SETI_HOME, 'upgrade')
const REFUSED = 'Only the user upgrades Seti, in Seti open in their browser; on the host, run seti upgrade'
const NO_AUTH = {}

type Headers = Record<string, string>

const available = (version: string, checkedAt = new Date()): SetiUpdate => ({
  state: 'available',
  branch: 'main',
  latest: null,
  behind: null,
  notable: null,
  checked_at: checkedAt.toISOString(),
  error: null,
  command: 'seti upgrade',
  release: { version, url: `https://example.com/owner/seti/releases/tag/v${version}`, notes: [] },
})

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

/** The page the local token signed in on this machine. */
async function localPage(): Promise<Headers> {
  const res = await api.sendRaw('POST', '/local-session', { token: credential('local-token-user') ?? '' }, NO_AUTH)
  expect(res.status).toBe(200)
  return { ...LOCAL, cookie: cookieOf(res) }
}

const upgrade = async (headers: Headers, body: unknown = { version: '1.3.0' }) =>
  api.send<SetiUpgradeStatus['run']>('POST', '/system/upgrade', body, headers)
const status = async (headers: Headers) => api.send<SetiUpgradeStatus>('GET', '/system/upgrade', undefined, headers)

function unitWrote(log: string, exit?: number): void {
  fs.appendFileSync(path.join(RUN_DIR, 'log'), log)
  if (exit !== undefined) {
    fs.writeFileSync(path.join(RUN_DIR, 'exit'), `${String(exit)}\n`)
  }
}

/** What install.sh records where it checks the download, as the unit leaves it. */
const verified = (value: string) => {
  fs.writeFileSync(path.join(RUN_DIR, 'verified'), `${value}\n`)
}

beforeEach(() => {
  fs.rmSync(RUN_DIR, { recursive: true, force: true })
  Object.assign(fake, { running: '1.2.0', unavailable: null, active: true, startFails: false, started: [] })
  fake.update = available('1.3.0')
})

afterAll(() => {
  modHost.stopAll()
})

describe('who may upgrade Seti', () => {
  it('refuses the EA, agents, mods, paired devices and Access alone, and starting with the bare token', async () => {
    const agent = { id: 'upgrade-agent', title: 'Agent', seti_control: 'full' as const }
    for (const method of ['GET', 'POST']) {
      const body = method === 'POST' ? { version: '1.3.0' } : undefined
      expect((await api.send(method, '/system/upgrade', body, { ...LOCAL, ...EA_AUTH })).status).toBe(403)
      const asTool = await asAgent(agent, async () => api.send(method, '/system/upgrade', body, NO_AUTH))
      expect(asTool).toMatchObject({ status: 403, error: REFUSED })
      const asModCall = await asMod({ id: 'sample', grants: [] }, async () =>
        api.send(method, '/system/upgrade', body, NO_AUTH),
      )
      expect(asModCall).toMatchObject({ status: 403 })
    }
    const onLocalhost = userApi(app)
    const phone = await pairedDevice(onLocalhost)
    expect((await fromDevice(onLocalhost, phone, { method: 'GET', path: '/system/upgrade' })).status).toBe(403)
    const write = { method: 'POST', path: '/system/upgrade', body: { version: '1.3.0' } }
    expect((await fromDevice(onLocalhost, phone, write)).status).toBe(403)
    expect((await status({ ...LOCAL, ...USER_AUTH })).status).toBe(200)
    expect(await upgrade({ ...LOCAL, ...USER_AUTH })).toMatchObject({ status: 403, error: REFUSED })
    const access = { ...PUBLIC, 'cf-access-jwt-assertion': 'good' }
    expect(await upgrade(access)).toMatchObject({ status: 403, error: REFUSED })
    expect(fake.started).toEqual([])
  })

  it("refuses a request that is not Seti's own page, even with the page's cookie", async () => {
    const page = await localPage()
    expect((await upgrade({ ...page, 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await upgrade({ ...page, 'sec-fetch-site': 'same-site' })).status).toBe(403)
    const unmarked = Object.fromEntries(Object.entries(page).filter(([name]) => name !== 'sec-fetch-site'))
    expect((await upgrade(unmarked)).status).toBe(403)
    expect((await upgrade({ ...page, origin: 'https://evil.example' })).status).toBe(403)
    expect((await status({ ...page, 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(fake.started).toEqual([])
  })

  it('asks a passkey session for a passkey check made for this upgrade, within the last minute', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const enroll = { ...PUBLIC, 'cf-access-jwt-assertion': 'good' }
    const options = await api.sendOk<{ ceremony: string; options: { challenge: string } }>(
      'POST',
      '/auth/passkeys/options',
      {},
      enroll,
    )
    const res = await api.sendRaw(
      'POST',
      '/auth/passkeys',
      { ceremony: options.ceremony, name: 'Phone', response: key.register(options.options.challenge) },
      enroll,
    )
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: PasskeyInfo }).data.name).toBe('Phone')
    const session = { ...PUBLIC, cookie: cookieOf(res) }
    expect(await upgrade(session)).toMatchObject({ status: 403, error: STEP_UP_REFUSAL })
    expect(fake.started).toEqual([])

    const stepUp = async () => {
      const start = await api.sendOk<{ ceremony: string; options: { challenge: string } }>(
        'POST',
        '/auth/step-up/options',
        {},
        session,
      )
      const check = { ceremony: start.ceremony, response: key.assert(start.options.challenge) }
      expect((await api.sendRaw('POST', '/auth/step-up', check, session)).status).toBe(200)
    }
    await stepUp()
    vi.useFakeTimers({ now: Date.now() + 90_000, toFake: ['Date'] })
    try {
      expect(await upgrade(session)).toMatchObject({ status: 403, error: STEP_UP_REFUSAL })
    } finally {
      vi.useRealTimers()
    }
    expect(fake.started).toEqual([])

    await stepUp()
    expect(await upgrade(session)).toMatchObject({ status: 200, data: { from: '1.2.0', to: '1.3.0' } })
    expect(fake.started).toEqual(['1.3.0'])
    await auditEvents.settled()
    expect(await auditEvents.latest('system.upgrade_started')).toMatchObject({
      actor: 'user',
      summary: 'Started the upgrade from Seti 1.2.0 to 1.3.0',
      detail: { from: '1.2.0', to: '1.3.0', via: 'passkey', passkey: 'Phone' },
    })
  })
})

describe('what Update installs', () => {
  it('is only the release the check found, never one the request names', async () => {
    const page = await localPage()
    expect(await upgrade(page, { version: '9.9.9' })).toMatchObject({
      status: 409,
      error: 'Seti 1.3.0 is the latest release now; read its notes and confirm again',
    })
    const url = 'https://evil.example/seti.tar.gz'
    expect((await upgrade(page, { version: '1.3.0', url })).status).toBe(400)
    expect((await upgrade(page, { version: '../1.3.0' })).status).toBe(400)
    expect(fake.started).toEqual([])
    expect((await upgrade(page)).status).toBe(200)
    expect(fake.started).toEqual(['1.3.0'])
  })

  it('refuses a stale or failed check and a release no newer than the running one', async () => {
    const page = await localPage()
    fake.update = available('1.3.0', new Date(Date.now() - 20 * 60_000))
    expect((await upgrade(page)).error).toBe('The update check is too old; open About again so Seti checks once more')
    fake.update = { ...available('1.3.0'), state: 'unknown', release: null, error: 'The release host did not answer' }
    expect((await upgrade(page)).error).toBe(
      'Seti could not check for a newer release: The release host did not answer',
    )
    for (const version of ['1.2.0', '1.1.9']) {
      fake.update = available(version)
      expect(await upgrade(page, { version })).toMatchObject({
        status: 409,
        error: 'No release newer than Seti 1.2.0 is out',
      })
    }
    expect(fake.started).toEqual([])
  })

  it('is absent where Seti cannot restart itself, with the reason', async () => {
    const page = await localPage()
    fake.unavailable = 'Seti does not run as seti.service under systemd here, so it cannot restart itself'
    expect((await status(page)).data).toMatchObject({ unavailable: fake.unavailable, run: null })
    expect(await upgrade(page)).toMatchObject({ status: 409, error: fake.unavailable })
    expect(fake.started).toEqual([])
  })
})

describe('an upgrade Update started', () => {
  it('runs one at a time, reports its steps, and says it succeeded once the new release runs', async () => {
    const page = await localPage()
    expect((await upgrade(page)).status).toBe(200)
    expect(await upgrade(page)).toMatchObject({ status: 409, error: 'The upgrade to Seti 1.3.0 is still running' })
    unitWrote('\n==> Fetching Seti 1.3.0\nVerified by checksum and build attestation.\n  ok    unpacked\n')
    expect((await status(page)).data.run).toMatchObject({ stage: 'downloading', verification: null })
    verified('attestation')
    expect((await status(page)).data.run).toMatchObject({ stage: 'downloading', verification: 'attestation' })
    unitWrote('\n==> Installing its dependencies\n')
    expect((await status(page)).data).toMatchObject({
      release: { version: '1.3.0' },
      running_turns: 0,
      run: { from: '1.2.0', to: '1.3.0', stage: 'installing', outcome: 'running', running: null, log_tail: [] },
    })

    unitWrote('==> Backing up the database\n==> Restarting\n==> Checking that it runs\n  ok    Seti 1.3.0 runs\n', 0)
    fake.running = '1.3.0'
    fake.active = false
    expect((await status(page)).data.run).toMatchObject({ stage: 'checking', outcome: 'succeeded', running: '1.3.0' })
    await auditEvents.settled()
    expect(await auditEvents.latest('system.upgrade_ended')).toMatchObject({
      actor: 'system',
      summary: 'Seti upgraded from 1.2.0 to 1.3.0; verified against its build attestation',
      detail: { outcome: 'succeeded', running: '1.3.0', exit: 0, verification: 'attestation' },
    })
    expect(fake.started).toEqual(['1.3.0'])
  })

  it('says where Seti stayed when it failed, with the end of its output and no secret', async () => {
    const page = await localPage()
    expect((await upgrade(page)).status).toBe(200)
    verified('checksum')
    unitWrote(
      [
        'Verified by checksum only: gh is not signed in (gh auth login), so the build attestation was not checked.',
        '==> Installing its dependencies',
        '  tarball https://evil.example/x.tgz: Checksum and build attestation verified.',
        '==> Restarting',
        '==> Checking that it runs',
        'Seti did not answer /api/ping within 180s',
        "  psql -X -d 'postgresql://seti:hunter2secret@db.internal/seti' -c 'CREATE DATABASE x'",
        '  FAIL  Upgrade to 1.3.0 failed; Seti 1.2.0 runs again.',
        '',
      ].join('\n'),
      1,
    )
    fake.active = false
    const run = (await status(page)).data.run
    expect(run).toMatchObject({ stage: 'checking', verification: 'checksum', outcome: 'failed', running: '1.2.0' })
    expect(run?.log_tail.at(-1)).toBe('  FAIL  Upgrade to 1.3.0 failed; Seti 1.2.0 runs again.')
    expect(JSON.stringify(run)).not.toContain('hunter2secret')
    await auditEvents.settled()
    const ended = await auditEvents.latest('system.upgrade_ended')
    expect(ended).toMatchObject({ summary: 'Seti did not upgrade to 1.3.0; Seti 1.2.0 runs; checksum only' })
    expect(JSON.stringify(ended)).not.toContain('hunter2secret')
    expect((await upgrade(page)).status).toBe(200)
  })

  it('shows only the three values install.sh records, and never one left from an earlier run', async () => {
    const page = await localPage()
    for (const value of ['attestation', 'checksum', 'earlier'] as const) {
      expect((await upgrade(page)).status).toBe(200)
      verified(value)
      expect((await status(page)).data.run?.verification).toBe(value)
      unitWrote('', 1)
      fake.active = false
      expect((await status(page)).data.run).toMatchObject({ outcome: 'failed', verification: value })
      fake.active = true
    }
    expect((await upgrade(page)).status).toBe(200)
    expect((await status(page)).data.run?.verification).toBeNull()
    for (const value of ['verified', 'attestation checksum', '']) {
      verified(value)
      expect((await status(page)).data.run?.verification).toBeNull()
    }
  })

  it('is lost when its unit ends without an exit status, and failed when the unit will not start', async () => {
    const page = await localPage()
    expect((await upgrade(page)).status).toBe(200)
    fake.active = false
    expect((await status(page)).data.run).toMatchObject({ outcome: 'lost', running: '1.2.0', verification: null })
    await auditEvents.settled()
    expect((await auditEvents.latest('system.upgrade_ended'))?.summary).toBe(
      'The upgrade to Seti 1.3.0 stopped without saying how it ended; verification not recorded',
    )
    verified('attestation')
    expect((await status(page)).data.run).toMatchObject({ verification: null })

    fake.startFails = true
    expect(await upgrade(page)).toMatchObject({
      status: 500,
      error: 'Seti could not start the upgrade: Failed to connect to the user manager',
    })
    expect((await status(page)).data.run).toMatchObject({ outcome: 'failed', running: '1.2.0' })
  })
})
