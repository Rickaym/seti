import fs from 'node:fs'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import type {
  AccessDefault,
  ChannelInfo,
  ChannelSecret,
  MailReplies,
  MailThreading,
  ProfileSummary,
  Task,
  TaskAccessView,
  WebhookChannelInfo,
} from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { webhooks } from '../channels/service.js'
import { hmacHex } from '../channels/signature.js'
import { tasks } from '../db.js'
import { checkMailThreading } from '../gmail/readiness.js'
import { githubTokens } from '../secrets.js'
import { setupKey } from '../session-spec.js'
import { auditEvents } from '../store/audit.js'
import { updateTask } from '../task-actions.js'
import { requireTask } from '../tasks.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { TEST_CLIENT_ID, testAppKey } from '../test-github-app.js'
import { withBundledMods } from '../test-mods.js'

withBundledMods()

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-ea-refusals-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  query: (_params: { prompt: unknown; options?: Options }) => {
    const session = (async function* () {
      await Promise.resolve()
      yield* []
    })()
    return Object.assign(session, { close: () => undefined })
  },
}))

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const app = createApp()
const { sendRaw } = userApi(app, { headers: {} })
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
const USER = { ...BASE, ...USER_AUTH }
const EA = { ...BASE, ...EA_AUTH }

async function data<T>(res: Response): Promise<T> {
  expect(res.status).toBe(200)
  return ((await res.json()) as { data: T }).data
}

async function refused(res: Response): Promise<string> {
  expect(res.status).toBe(403)
  return ((await res.json()) as { error: { detail: string } }).error.detail
}

const idleTask = async (id: string) => {
  await tasks.insert({ id, title: id, repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
}

describe('security settings stay with the user', () => {
  it('lets the EA read the sandbox settings but not change them', async () => {
    const sandbox = await data<{ policy: { enabled: boolean } }>(await sendRaw('GET', '/sandbox', undefined, EA))
    expect(sandbox.policy.enabled).toBe(true)
    const off = { ...sandbox.policy, enabled: false }
    expect(await refused(await sendRaw('PUT', '/sandbox', off, EA))).toBe(
      'The EA cannot change the sandbox; the user does that in Seti',
    )
    expect(
      (await data<{ policy: { enabled: boolean } }>(await sendRaw('PUT', '/sandbox', off, USER))).policy.enabled,
    ).toBe(false)
    await data(await sendRaw('PUT', '/sandbox', sandbox.policy, USER))
  })

  it('refuses the EA every credential and connection route, and lets it assign a credential', async () => {
    const role = { role_arn: 'arn:aws:iam::123456789012:role/seti-read', external_id: null, region: 'us-east-1' }
    const aws = { ...role, session_minutes: 60 }
    const connection = { name: 'vendor', kind: 'key', env: 'VENDOR_KEY', hosts: ['api.example.com'] }
    expect(await refused(await sendRaw('GET', '/credentials', undefined, EA))).toBe(
      'The EA cannot see or change credentials or their tokens; the user does that in Seti',
    )
    await refused(await sendRaw('POST', '/credentials/profiles', { name: 'EA made' }, EA))
    await refused(await sendRaw('PUT', '/credentials/profiles/default/aws', aws, EA))
    await refused(await sendRaw('PUT', '/credentials/profiles/default/github', { value: 'github_pat_eaeaeaeaea' }, EA))
    await refused(await sendRaw('DELETE', '/credentials/profiles/default', undefined, EA))
    expect(await refused(await sendRaw('GET', '/connections', undefined, EA))).toBe(
      'The EA cannot see or change connections or their values; the user does that in Seti',
    )
    await refused(await sendRaw('POST', '/connections', { ...connection, values: { value: 'secret-value' } }, EA))
    await refused(await sendRaw('PUT', '/connections/any', connection, EA))
    await refused(await sendRaw('PUT', '/connections/any/values/value', { value: 'secret-value' }, EA))
    await refused(await sendRaw('PUT', '/connections/any/credentials', { profile_ids: ['default'] }, EA))
    await refused(await sendRaw('DELETE', '/connections/any', undefined, EA))

    const created = await data<{ id: string }>(await sendRaw('POST', '/credentials/profiles', { name: 'Work' }, USER))
    const key = testAppKey().privateKey
    await githubTokens(created.id).app.put(JSON.stringify({ client_id: TEST_CLIENT_ID, private_key: key }))
    const summaries = await data<ProfileSummary[]>(await sendRaw('GET', '/credential-profiles', undefined, EA))
    expect(summaries.map((profile) => profile.name)).toEqual(['Default', 'Work'])
    for (const { github_app: githubApp, ...rest } of summaries) {
      expect(JSON.stringify(rest)).not.toMatch(/rules|aws|github|token|owner|client_id|permission|key|fingerprint/)
      if (githubApp !== null) {
        expect(new Set(Object.keys(githubApp))).toEqual(new Set(['name', 'bot', 'owners', 'error', 'checked_at']))
      }
    }
    expect(summaries.map((profile) => profile.github_app === null)).toEqual([true, false])
    const whole = JSON.stringify(summaries)
    expect(whole).not.toMatch(/rules|aws|token|client_id|permission|private|fingerprint|PRIVATE KEY/)
    expect(whole).not.toContain(TEST_CLIENT_ID)
    await githubTokens(created.id).app.clear()
    await idleTask('ea-profile')
    const task = await data<Task>(await sendRaw('PATCH', '/tasks/ea-profile', { profile_id: created.id }, EA))
    expect(task.profile_id).toBe(created.id)
    expect(await auditEvents.latest('task.profile_changed')).toMatchObject({
      subject_id: 'ea-profile',
      detail: { profile: 'Work', via: 'ea' },
    })
  })

  it('refuses the EA sign-in, passkeys, ssh changes and the secrets routes, reads included', async () => {
    await refused(await sendRaw('GET', '/auth', undefined, EA))
    await refused(await sendRaw('GET', '/auth/passkeys', undefined, EA))
    await refused(await sendRaw('PUT', '/auth/enforcement', { enforced: false }, EA))
    await refused(await sendRaw('POST', '/local-session', { token: 'x'.repeat(40) }, EA))
    expect((await sendRaw('GET', '/auth/passkeys', undefined, USER)).status).toBe(200)
    expect((await sendRaw('GET', '/ssh', undefined, EA)).status).toBe(200)
    expect(await refused(await sendRaw('POST', '/ssh/hosts', { alias: 'ea', hostname: '203.0.113.5' }, EA))).toBe(
      'The EA cannot change ssh hosts, keys, passwords or trusted host keys; the user does that in Seti',
    )
    await refused(await sendRaw('PUT', '/credentials/profiles/default/ssh-hosts/ea', {}, EA))
    await refused(await sendRaw('PATCH', '/ssh/keys/k', { name: 'ea' }, EA))
    await refused(await sendRaw('GET', '/secrets', undefined, EA))
    expect((await sendRaw('GET', '/secrets', undefined, USER)).status).toBe(200)
  })

  it("lets only the user take an older agent's home folders away, once and for good", async () => {
    const id = 'home-access-agent'
    await tasks.insert({ id, title: id, repo_id: null, cwd: scratch, worktree: false, pr_urls: [], home_access: true })
    const before = await setupKey(await requireTask(id))
    expect(await refused(await sendRaw('PATCH', `/tasks/${id}`, { home_access: false }, EA))).toBe(
      "The EA cannot change an agent's home folders; the user does that in Seti",
    )
    const caller = await requireTask(id)
    await expect(asAgent(caller, async () => updateTask(id, { home_access: false }))).rejects.toThrow(
      "Agents cannot change an agent's home folders",
    )
    expect((await requireTask(id)).home_access).toBe(true)
    expect((await sendRaw('PATCH', `/tasks/${id}`, { home_access: true }, USER)).status).toBe(400)

    expect((await data<Task>(await sendRaw('PATCH', `/tasks/${id}`, { home_access: false }, USER))).home_access).toBe(
      false,
    )
    expect(await setupKey(await requireTask(id))).not.toBe(before)
    expect(await auditEvents.latest('task.access_changed')).toMatchObject({
      actor: 'user',
      subject_id: id,
      summary: `Took your home folders out of the sandbox of task "${id}"`,
      detail: { home_access: false },
    })
    await idleTask('born-private')
    expect((await requireTask('born-private')).home_access).toBe(false)
  })

  it('starts EA agents sandboxed and only with the ssh and AWS defaults', async () => {
    const base = { title: 'EA agent', prompt: 'Say hi' }
    expect(await refused(await sendRaw('POST', '/tasks', { ...base, sandbox: false }, EA))).toContain(
      'outside the sandbox',
    )
    for (const choice of [
      { kind: 'aws', id: 'aws', enabled: true },
      { kind: 'ssh', id: 'box', enabled: true },
      { kind: 'ssh', id: 'box', enabled: false },
    ]) {
      expect(await refused(await sendRaw('POST', '/tasks', { ...base, access: [choice] }, EA))).toBe(
        'The EA cannot choose ssh hosts, network hosts or AWS for agents; the user does that in Seti',
      )
    }
    const byEa = await data<Task>(await sendRaw('POST', '/tasks', base, EA))
    expect(byEa.sandbox).toBe(true)
    const view = await data<TaskAccessView>(await sendRaw('GET', `/tasks/${byEa.id}/access`, undefined, EA))
    expect(view.items.filter((item) => item.kind === 'aws' || item.kind === 'ssh').every((item) => !item.enabled)).toBe(
      true,
    )
    const byUser = await data<Task>(await sendRaw('POST', '/tasks', { ...base, sandbox: false }, USER))
    expect(byUser.sandbox).toBe(false)
  })

  it("never lets the EA change an agent's sandbox, ssh hosts or AWS, while it may view them", async () => {
    await idleTask('access-task')
    const key = await data<{ id: string }>(await sendRaw('POST', '/ssh/keys', { name: 'refusals' }, USER))
    const host = { alias: 'box', hostname: '203.0.113.5', user: 'ops', key_id: key.id }
    await data(await sendRaw('POST', '/ssh/hosts', host, USER))
    for (const change of [{ sandbox: false }, { sandbox: true }]) {
      await refused(await sendRaw('PATCH', '/tasks/access-task', change, EA))
      await refused(await sendRaw('PATCH', '/tasks/access-task', { title: 'Renamed', ...change }, EA))
    }
    for (const change of [
      { kind: 'ssh', id: 'box', enabled: true },
      { kind: 'ssh', id: 'box', enabled: null },
      { kind: 'aws', id: 'aws', enabled: true },
    ]) {
      await refused(await sendRaw('PUT', '/tasks/access-task/access', change, EA))
      await refused(await sendRaw('PUT', '/access/defaults', { ...change, enabled: true }, EA))
    }
    const view = await data<TaskAccessView>(await sendRaw('GET', '/tasks/access-task/access', undefined, EA))
    expect(view.items.find((item) => item.kind === 'ssh' && item.id === 'box')).toMatchObject({ enabled: false })
    const catalog = await data<AccessDefault[]>(await sendRaw('GET', '/access', undefined, EA))
    expect(catalog.find((item) => item.kind === 'aws')).toMatchObject({ default_enabled: false })
    expect(await auditEvents.latest('system.access_default_changed')).toBeUndefined()

    const mcp = await data<TaskAccessView>(
      await sendRaw('PUT', '/tasks/access-task/access', { kind: 'mcp', id: 'clickup', enabled: false }, EA),
    )
    expect(mcp.items.find((item) => item.kind === 'mcp' && item.id === 'clickup')).toMatchObject({ override: false })
    const byUser = await data<TaskAccessView>(
      await sendRaw('PUT', '/tasks/access-task/access', { kind: 'ssh', id: 'box', enabled: true }, USER),
    )
    expect(byUser.items.find((item) => item.kind === 'ssh' && item.id === 'box')).toMatchObject({ enabled: true })
    expect((await tasks.get('access-task'))?.title).toBe('access-task')
    expect((await data<Task>(await sendRaw('PATCH', '/tasks/access-task', { title: 'Renamed' }, EA))).title).toBe(
      'Renamed',
    )
    expect((await data<Task>(await sendRaw('PATCH', '/tasks/access-task', { sandbox: false }, USER))).sandbox).toBe(
      false,
    )
    await data(await sendRaw('DELETE', '/ssh/hosts/box', undefined, USER))
    await data(await sendRaw('DELETE', `/ssh/keys/${key.id}`, undefined, USER))
  })

  it('refuses the EA every share route and the Sharing switch, reads included', async () => {
    const what = 'The EA cannot share files outside Seti; the user does that in Seti'
    await idleTask('share-task')
    expect(await refused(await sendRaw('GET', '/shares', undefined, EA))).toBe(what)
    expect(await refused(await sendRaw('PUT', '/shares/settings', { enabled: true }, EA))).toBe(what)
    expect(await refused(await sendRaw('POST', '/tasks/share-task/shares', { root: 'cwd', path: 'x.md' }, EA))).toBe(
      what,
    )
    expect(await refused(await sendRaw('GET', '/tasks/share-task/shares?root=cwd&path=x.md', undefined, EA))).toBe(what)
    expect(await refused(await sendRaw('POST', '/shares/revoke-all', {}, EA))).toBe(what)
    expect((await data<{ enabled: boolean }>(await sendRaw('GET', '/shares', undefined, USER))).enabled).toBe(false)
  })

  it('never runs a shell command for the EA', async () => {
    await idleTask('shell-task')
    expect(await refused(await sendRaw('POST', '/tasks/shell-task/shell', { command: 'id' }, EA))).toBe(
      'The EA cannot run shell commands; the user does that in Seti',
    )
    expect(await auditEvents.latest('task.shell_run')).toBeUndefined()
    expect((await sendRaw('POST', '/tasks/missing-task/shell', { command: 'id' }, USER)).status).toBe(404)
  })

  it('adds only remote MCP servers without credential headers for the EA, never finishes OAuth, hosts one or sets a secret', async () => {
    const stdio = { name: 'local-tool', scope: 'user', transport: 'stdio', command: 'touch', args: ['marker'] }
    await refused(await sendRaw('POST', '/mcp/servers', stdio, EA))
    const headers = [{ key: 'Authorization', value: 'Bearer abc' }]
    const remote = { name: 'tracker', scope: 'user', transport: 'http', url: 'https://mcp.tracker.test/mcp' }
    await refused(await sendRaw('POST', '/mcp/servers', { ...remote, headers }, EA))
    await refused(
      await sendRaw('POST', '/mcp/servers', { ...remote, oauth: { client_id: 'app', client_secret: 's' } }, EA),
    )
    const callback = { callback_url: 'http://localhost:1234/callback?code=abc&state=def' }
    await refused(await sendRaw('POST', '/mcp/auth/some-session/complete', callback, EA))
    expect((await sendRaw('GET', '/mcp/auth/callback?code=abc&state=def', undefined, EA)).status).toBe(403)
    await refused(await sendRaw('PUT', '/mcp/host/tracker', { on: true }, EA))
    await refused(await sendRaw('PUT', '/mcp/marks/tracker', { service: 'slack-client' }, EA))
    const mail = { service: 'mail', tools: { send: [], read: [], thread: [], manage: [] }, fields: {} }
    await refused(await sendRaw('PUT', '/mcp/marks/tracker', mail, EA))
    await refused(await sendRaw('DELETE', '/mcp/marks/tracker', undefined, EA))
    await refused(await sendRaw('PUT', '/mcp/tracker/client-secret', { client_secret: 'value' }, EA))
    expect((await sendRaw('POST', '/mcp/auth/some-session/complete', callback, USER)).status).not.toBe(403)
  })
})

describe('the Gmail sign-in check stays with the user', () => {
  it('refuses the EA and agents the check and its details, and runs it for the user', async () => {
    const check = '/channels/mail-replies/check'
    expect(await refused(await sendRaw('POST', check, {}, EA))).toBe(
      'The EA cannot check the Gmail sign-in for threaded replies; the user does that in Seti',
    )
    await idleTask('mail-check-agent')
    const agent = await requireTask('mail-check-agent')
    await expect(asAgent(agent, async () => checkMailThreading())).rejects.toThrow(
      'Agents cannot check the Gmail sign-in for threaded replies',
    )
    expect(await auditEvents.latest('system.mail_readiness_checked')).toBeUndefined()

    const checked = await data<MailThreading>(await sendRaw('POST', check, {}, USER))
    expect(checked).toMatchObject({ state: 'not_ready', detail: { reason: 'no_sign_in', profile: null } })
    const byEa = await data<MailReplies>(await sendRaw('GET', '/channels/mail-replies', undefined, EA))
    expect(byEa.threaded).toEqual({ state: 'not_ready', detail: null })
    const byUser = await data<MailReplies>(await sendRaw('GET', '/channels/mail-replies', undefined, USER))
    expect(byUser.threaded.detail?.reason).toBe('no_sign_in')
    expect(await auditEvents.latest('system.mail_readiness_checked')).toMatchObject({
      actor: 'user',
      detail: { ready: false, reason: 'no_sign_in' },
    })
  })
})

describe('webhook secrets never reach the EA', () => {
  it('holds a secret the EA had Seti issue until the user reveals it once', async () => {
    const res = await sendRaw('POST', '/channels', { name: 'Uptime', preset: 'generic' }, EA)
    const text = await res.clone().text()
    const created = await data<ChannelSecret>(res)
    expect(created.secret).toBeNull()
    expect(created.channel.secret_pending).toBe('reveal')
    expect(text).not.toContain('whsec_')
    const id = created.channel.id

    await refused(await sendRaw('POST', `/channels/${id}/reveal`, {}, EA))
    const listed = await sendRaw('GET', '/channels', undefined, EA)
    expect(await listed.clone().text()).not.toContain('whsec_')
    expect((await data<WebhookChannelInfo[]>(listed)).find((info) => info.id === id)?.secret_pending).toBe('reveal')

    const revealed = await data<ChannelSecret>(await sendRaw('POST', `/channels/${id}/reveal`, {}, USER))
    expect(revealed.secret).toMatch(/^whsec_/)
    expect(revealed.channel.secret_pending).toBeNull()
    expect(await auditEvents.latest('system.channel_secret_revealed')).toMatchObject({ subject_id: id })
    expect((await sendRaw('POST', `/channels/${id}/reveal`, {}, USER)).status).toBe(409)

    const body = JSON.stringify({ title: 'api down', severity: 'critical' })
    const hook = await app.request(`/hooks/${id}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3006',
        'content-type': 'application/json',
        'x-seti-signature': `sha256=${hmacHex(revealed.secret ?? '', body)}`,
      },
      body,
    })
    expect(hook.status).toBe(200)

    const rotated = await sendRaw('POST', `/channels/${id}/rotate`, {}, EA)
    expect(await rotated.clone().text()).not.toContain('whsec_')
    expect((await data<ChannelSecret>(rotated)).channel.secret_pending).toBe('reveal')
    const byUser = await data<ChannelSecret>(await sendRaw('POST', `/channels/${id}/rotate`, {}, USER))
    expect(byUser.secret).toMatch(/^whsec_/)
    expect(byUser.channel.secret_pending).toBeNull()
  })

  it('refuses secret values from the EA and leaves a sender secret for the user to paste', async () => {
    const pasted = ['sentry', 'client', 'secret', 'value'].join('-')
    await refused(await sendRaw('POST', '/channels', { name: 'Sentry', preset: 'sentry', secret: pasted }, EA))
    const created = await data<ChannelSecret>(
      await sendRaw('POST', '/channels', { name: 'Sentry', preset: 'sentry' }, EA),
    )
    expect(created.channel.secret_pending).toBe('paste')
    const id = created.channel.id
    await refused(await sendRaw('POST', `/channels/${id}/rotate`, { secret: pasted }, EA))
    expect((await sendRaw('POST', `/channels/${id}/rotate`, {}, EA)).status).toBe(400)

    await expect(webhooks.sendTest(id)).rejects.toThrow("the sender's secret is not pasted yet")
    const rotated = await data<ChannelSecret>(await sendRaw('POST', `/channels/${id}/rotate`, { secret: pasted }, USER))
    expect(rotated.channel.secret_pending).toBeNull()
    expect(
      (await data<ChannelInfo>(await sendRaw('POST', `/channels/${id}/test`, {}, USER))).deliveries[0]?.status,
    ).toBe('accepted')
  })

  it('keeps the user flow: the secret comes back at once and there is nothing to reveal', async () => {
    const created = await data<ChannelSecret>(
      await sendRaw('POST', '/channels', { name: 'Mine', preset: 'github' }, USER),
    )
    expect(created.secret).toMatch(/^whsec_/)
    expect(created.channel.secret_pending).toBeNull()
    expect((await sendRaw('POST', `/channels/${created.channel.id}/reveal`, {}, USER)).status).toBe(409)
  })
})
