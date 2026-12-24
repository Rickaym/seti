import type { CredentialProfile, CredentialsOverview, GitHubAppInput, ProfileSummary } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { createProfile, credentialsOverview, setProfileGitHubApp, testProfileGitHubApp } from './credential-profiles.js'
import { sql } from './db.js'
import { clearApp, githubApps } from './github-app-sign-in.js'
import { agentToken, agentTokenStamp, githubTokenMode } from './github-token.js'
import { githubTokens } from './secrets.js'
import { auditEvents } from './store/audit.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'
import { fakeGitHub, TEST_CLIENT_ID, testAppKey, type FakeGitHubOptions } from './test-github-app.js'

const app = createApp()
const LOCAL = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006', ...USER_AUTH }
const { sendRaw } = userApi(app, { headers: {}, auth: LOCAL })
const KEY = testAppKey()
const INPUT: GitHubAppInput = { client_id: TEST_CLIENT_ID, private_key: KEY.privateKey.trim() }
const GITHUB = `github_pat_${'D3f4G5'.repeat(12)}`
const OWNER_TOKEN = `github_pat_${'H6j7K8'.repeat(12)}`
const URL_APP = '/credentials/profiles/default/github-app'

let github = fakeGitHub({ publicKey: KEY.publicKey, now: () => Date.now() })

function useGitHub(options: Partial<FakeGitHubOptions> = {}) {
  github = fakeGitHub({
    publicKey: KEY.publicKey,
    now: () => Date.now(),
    installed: { 'octo-org': { id: 41, type: 'Organization' }, octocat: { id: 42, type: 'User' } },
    ...options,
  })
  vi.stubGlobal('fetch', github.fetch)
}

async function send(method: string, url: string, body?: unknown, headers: Record<string, string> = LOCAL) {
  const res = await sendRaw(method, url, body, {
    ...headers,
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
  })
  return { status: res.status, text: await res.text() }
}

async function profileOf(method: string, url: string, body?: unknown): Promise<CredentialProfile> {
  const res = await send(method, url, body)
  expect(res.status, res.text).toBe(200)
  expect(res.text).not.toContain('PRIVATE KEY')
  return (JSON.parse(res.text) as { data: CredentialProfile }).data
}

beforeEach(async () => {
  await sql`DELETE FROM secret`
  await clearApp('default')
  githubApps.forget(INPUT)
  useGitHub()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("a credential's GitHub App", () => {
  it('signs in once on set and shows what GitHub said, never the key', async () => {
    const profile = await profileOf('PUT', URL_APP, INPUT)
    expect(profile.github.app).toMatchObject({
      client_id: TEST_CLIENT_ID,
      name: 'Octo App',
      bot: 'octo-app[bot]',
      owners: ['octo-org', 'octocat'],
      permissions: { contents: 'write', metadata: 'read' },
      error: null,
    })
    expect(github.calls.map((call) => call.path)).toEqual(['/app', '/app/installations?per_page=100'])
    const overview = await send('GET', '/credentials')
    expect(overview.text).not.toContain('PRIVATE KEY')
    expect(github.calls).toHaveLength(2)
  })

  it('refuses a key GitHub rejects and stores nothing', async () => {
    const before = (await auditEvents.latest('system.secret_set'))?.id
    useGitHub({ refuse: { app: { status: 401, message: 'A JSON web token could not be decoded' } } })
    const res = await send('PUT', URL_APP, INPUT)
    expect(res.status).toBe(400)
    expect(res.text).toContain("GitHub refused the App's key (401: A JSON web token could not be decoded)")
    expect(await githubTokens('default').app.row()).toBeUndefined()
    expect((await auditEvents.latest('system.secret_set'))?.id).toBe(before)
  })

  it('refuses a body that is not a client id and a whole key file', async () => {
    const half = { client_id: TEST_CLIENT_ID, private_key: KEY.privateKey.split('\n').slice(0, 3).join('\n') }
    expect((await send('PUT', URL_APP, half)).status).toBe(400)
    expect((await send('PUT', URL_APP, { ...INPUT, client_id: 'not an id' })).status).toBe(400)
    expect(github.calls).toEqual([])
  })

  it('audits set and clear with the client id and never the key', async () => {
    await profileOf('PUT', URL_APP, INPUT)
    const set = await auditEvents.latest('system.secret_set')
    expect(set).toMatchObject({
      summary: `Set the GitHub App ${TEST_CLIENT_ID} of the credential Default`,
      detail: { profile: 'Default', name: 'github_app', client_id: TEST_CLIENT_ID },
    })
    expect((await profileOf('DELETE', URL_APP)).github.app).toBeNull()
    const cleared = await auditEvents.latest('system.secret_cleared')
    expect(cleared).toMatchObject({ detail: { name: 'github_app', client_id: TEST_CLIENT_ID } })
    await profileOf('DELETE', URL_APP)
    expect((await auditEvents.latest('system.secret_cleared'))?.id).toBe(cleared?.id)
    const page = await send('GET', '/audit?limit=50')
    expect(page.text).not.toContain('PRIVATE KEY')
    expect(JSON.stringify([set, cleared])).not.toContain(KEY.privateKey.split('\n')[1] ?? 'missing')
  })

  it('tests the App again on Test, keeping the reason GitHub refused', async () => {
    expect((await send('POST', `${URL_APP}/test`)).status).toBe(404)
    await profileOf('PUT', URL_APP, INPUT)
    useGitHub({ refuse: { installations: { status: 500, message: 'Server Error' } } })
    const tested = await profileOf('POST', `${URL_APP}/test`)
    expect(tested.github.app).toMatchObject({
      bot: 'octo-app[bot]',
      error: 'GitHub answered the installation list with 500: Server Error',
    })
  })

  it('changes the stamp on set and clear, so sessions restart', async () => {
    expect(await agentTokenStamp()).toBeNull()
    expect(await githubTokenMode()).toBe('none')
    await profileOf('PUT', URL_APP, INPUT)
    const set = await agentTokenStamp()
    expect(set).toContain('github_app@')
    expect(await githubTokenMode()).toBe('agent')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await profileOf('PUT', URL_APP, INPUT)
    expect(await agentTokenStamp()).not.toBe(set)
    await profileOf('DELETE', URL_APP)
    expect(await agentTokenStamp()).toBeNull()
  })

  it('goes with a deleted credential', async () => {
    const work = await createProfile('Work')
    await profileOf('PUT', `/credentials/profiles/${work.id}/github-app`, INPUT)
    expect(await githubTokens(work.id).app.row()).toBeDefined()
    expect((await send('DELETE', `/credentials/profiles/${work.id}`)).status).toBe(204)
    expect(await githubTokens(work.id).app.row()).toBeUndefined()
  })
})

const named = (taskId?: string) => ({ named: true, ...(taskId === undefined ? {} : { taskId }) })
const picked = (taskId: string) => ({ named: false, pick: true, taskId })

async function defaultApp(): Promise<CredentialProfile['github']['app']> {
  const overview = await send('GET', '/credentials')
  const profiles = (JSON.parse(overview.text) as { data: CredentialsOverview }).data.profiles
  return profiles.find((profile) => profile.id === 'default')?.github.app ?? null
}

describe('which sign-in a request gets', () => {
  it("prefers the owner's token, then the App where installed, then the default token", async () => {
    await githubTokens('default').setDefault(GITHUB)
    await githubTokens('default').setOwner('octocat', OWNER_TOKEN)
    await profileOf('PUT', URL_APP, INPUT)
    expect(await agentToken('default', 'octocat')).toBe(OWNER_TOKEN)
    expect(await agentToken('default', 'octo-org')).toBe(github.minted[0])
    expect(await agentToken('default', 'globex')).toBe(GITHUB)
    expect(await agentToken('default', null)).toBe(GITHUB)
    expect(await agentToken('default', 'octo-org', { named: false })).toBe(GITHUB)
    await sql`DELETE FROM secret WHERE name = 'github_agent_token'`
    expect(await agentToken('default', 'globex')).toBeNull()
    expect(await agentToken('default', 'octo-org')).toBe(github.minted[0])
    expect(await agentToken('other', 'octo-org')).toBeNull()
  })

  it('fails closed on any App failure but "not installed", and keeps the failure visible', async () => {
    await githubTokens('default').setDefault(GITHUB)
    await profileOf('PUT', URL_APP, INPUT)
    useGitHub({ refuse: { mint: { status: 403, message: 'Resource not accessible by integration' } } })
    expect(await agentToken('default', 'octo-org')).toBeNull()
    expect(await agentToken('default', 'octo-org')).toBeNull()
    const failure = 'GitHub answered the token request with 403: Resource not accessible by integration'
    expect((await defaultApp())?.error).toBe(failure)
    expect(await agentToken('default', 'globex')).toBe(GITHUB)
    expect((await defaultApp())?.error).toBe(failure)
    useGitHub({ refuse: { lookup: { status: 502, message: 'Bad Gateway' } } })
    expect(await agentToken('default', 'initech')).toBeNull()
    expect((await defaultApp())?.error).toBe('GitHub answered the installation lookup with 502: Bad Gateway')
  })

  it('fails closed when the stored App will not open', async () => {
    await githubTokens('default').setDefault(GITHUB)
    await githubTokens('default').app.put('not json')
    expect(await agentToken('default', 'octo-org')).toBeNull()
    expect(await agentToken('default', 'octo-org', picked('task-broken'))).toBeNull()
    expect(await agentToken('default', null)).toBe(GITHUB)
  })

  it('shows no error for an owner the App is not installed on', async () => {
    await profileOf('PUT', URL_APP, INPUT)
    expect(await agentToken('default', 'globex')).toBeNull()
    expect((await defaultApp())?.error).toBeNull()
  })

  it("keeps an owner's failure until that owner works again, whatever else succeeds", async () => {
    await profileOf('PUT', URL_APP, INPUT)
    useGitHub({ refuse: { mint: { status: 500, message: 'Server Error' } } })
    expect(await agentToken('default', 'octo-org')).toBeNull()
    githubApps.forget(INPUT)
    useGitHub()
    expect(await agentToken('default', 'octocat')).toBe(github.minted[0])
    expect((await defaultApp())?.error).toBe('GitHub answered the token request with 500: Server Error')
    expect(await agentToken('default', 'octo-org')).toBe(github.minted[1])
    expect((await defaultApp())?.error).toBeNull()
  })
})

describe('owner-less GraphQL and search requests', () => {
  it("use the App's only installation", async () => {
    await githubTokens('default').setDefault(GITHUB)
    useGitHub({ installed: { 'octo-org': { id: 41, type: 'Organization' } } })
    await profileOf('PUT', URL_APP, INPUT)
    expect(await agentToken('default', null, picked('task-one'))).toBe(github.minted[0])
    expect(await agentToken('default', null, { named: false })).toBe(GITHUB)
  })

  it("use the installation on the owner of the agent's latest named request", async () => {
    await githubTokens('default').setDefault(GITHUB)
    await profileOf('PUT', URL_APP, INPUT)
    expect(await agentToken('default', null, picked('task-new'))).toBe(GITHUB)
    const token = await agentToken('default', 'octocat', named('task-new'))
    expect(await agentToken('default', null, picked('task-new'))).toBe(token)
    expect(await agentToken('default', null, picked('task-other'))).toBe(GITHUB)
  })

  it('count an owner whose own token signed the request when the App is known installed there', async () => {
    await githubTokens('default').setOwner('octo-org', OWNER_TOKEN)
    await profileOf('PUT', URL_APP, INPUT)
    expect(await agentToken('default', 'octo-org', named('task-owner'))).toBe(OWNER_TOKEN)
    expect(await agentToken('default', null, picked('task-owner'))).toBe(github.minted[0])
    expect(github.calls.at(-1)?.path).toBe('/app/installations/41/access_tokens')
  })

  it('go out with nothing on an App-only credential when no installation is picked', async () => {
    await profileOf('PUT', URL_APP, INPUT)
    expect(await agentToken('default', null, picked('task-none'))).toBeNull()
  })

  it('fail closed when the owner list cannot be read', async () => {
    await githubTokens('default').setDefault(GITHUB)
    await profileOf('PUT', URL_APP, INPUT)
    githubApps.forget(INPUT)
    useGitHub({ refuse: { installations: { status: 500, message: 'Server Error' } } })
    expect(await agentToken('default', null, picked('task-list'))).toBeNull()
  })
})

describe('reading a credential', () => {
  it('answers without waiting for GitHub and refreshes stale knowledge in the background', async () => {
    await profileOf('PUT', URL_APP, INPUT)
    await clearApp('default')
    await githubTokens('default').app.put(JSON.stringify(INPUT))
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = github.fetch
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      await held
      return slow(input, init)
    })
    const first = await defaultApp()
    expect(first).toMatchObject({ client_id: TEST_CLIENT_ID, name: null, owners: [], checked_at: null })
    release()
    await vi.waitFor(async () => {
      expect((await defaultApp())?.bot).toBe('octo-app[bot]')
    })
  })

  it('never signs in for the settings document', async () => {
    await profileOf('PUT', URL_APP, INPUT)
    await clearApp('default')
    await githubTokens('default').app.put(JSON.stringify(INPUT))
    const calls = github.calls.length
    for (const url of ['/settings-doc', '/settings-doc/defaults']) {
      const res = await send('GET', url)
      expect(res.status, res.text).toBe(200)
    }
    await credentialsOverview(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(github.calls).toHaveLength(calls)
  })
})

describe('who may read it', () => {
  it("shows the EA the App's name, bot, owners and error in the credential list, never the key", async () => {
    await profileOf('PUT', URL_APP, INPUT)
    const res = await send('GET', '/credential-profiles', undefined, { ...LOCAL, ...EA_AUTH })
    expect(res.status, res.text).toBe(200)
    expect(res.text).not.toContain('PRIVATE KEY')
    expect(res.text).not.toContain(TEST_CLIENT_ID)
    const [summary] = (JSON.parse(res.text) as { data: ProfileSummary[] }).data
    expect(summary?.github_app).toMatchObject({
      name: 'Octo App',
      bot: 'octo-app[bot]',
      owners: ['octo-org', 'octocat'],
      error: null,
    })
    expect(new Set(Object.keys(summary?.github_app ?? {}))).toEqual(
      new Set(['name', 'bot', 'owners', 'error', 'checked_at']),
    )
  })

  it('never signs in for the credential list, whoever reads it', async () => {
    await profileOf('PUT', URL_APP, INPUT)
    await clearApp('default')
    await githubTokens('default').app.put(JSON.stringify(INPUT))
    const calls = github.calls.length
    for (const headers of [{ ...LOCAL, ...EA_AUTH }, LOCAL]) {
      const res = await send('GET', '/credential-profiles', undefined, headers)
      expect(res.status, res.text).toBe(200)
      const [summary] = (JSON.parse(res.text) as { data: ProfileSummary[] }).data
      expect(summary?.github_app).toMatchObject({ name: null, checked_at: null })
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(github.calls).toHaveLength(calls)
  })

  it('shows GitHub text without hidden or direction characters', async () => {
    useGitHub({ refuse: { app: { status: 403, message: 'Key\u202E refused\u200B here' } } })
    await githubTokens('default').app.put(JSON.stringify(INPUT))
    await testProfileGitHubApp('default')
    const [profile] = (await credentialsOverview(false)).profiles
    expect(profile?.github.app?.error).toContain('Key refused here')
    expect(profile?.github.app?.error).not.toMatch(/[\u202E\u200B]/)
  })

  it('says in the settings document only whether an App is set', async () => {
    const before = await send('GET', '/settings-doc')
    expect(before.text).toContain('"github":{"default":"not set","owners":{},"app":"not set"}')
    await profileOf('PUT', URL_APP, INPUT)
    const after = await send('GET', '/settings-doc')
    expect(after.text).toContain('"app":"set"')
    expect(after.text).not.toContain(TEST_CLIENT_ID)
    expect(after.text).not.toContain('Octo App')
  })
})

describe('who may change it', () => {
  it('refuses the EA on every App route', async () => {
    for (const [method, url, body] of [
      ['PUT', URL_APP, INPUT],
      ['DELETE', URL_APP, undefined],
      ['POST', `${URL_APP}/test`, undefined],
    ] as const) {
      expect((await send(method, url, body, { ...LOCAL, ...EA_AUTH })).status, `${method} ${url}`).toBe(403)
    }
    expect(await githubTokens('default').app.row()).toBeUndefined()
  })

  it("refuses agents' seti tools and mods", async () => {
    const agent = { id: 't1', title: 'Agent', seti_control: 'full' as const }
    const mod = { id: 'sample', grants: [] }
    for (const write of [
      async () => setProfileGitHubApp('default', INPUT),
      async () => setProfileGitHubApp('default', null),
      async () => testProfileGitHubApp('default'),
    ]) {
      await expect(asAgent(agent, write)).rejects.toMatchObject({ status: 403 })
      await expect(asMod(mod, write)).rejects.toMatchObject({ status: 403 })
    }
    expect(await githubTokens('default').app.row()).toBeUndefined()
    expect(github.calls).toEqual([])
  })
})
