import { DEFAULT_PROFILE_ID, type IntegrationStatus, type ListedThread } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { now, sql } from './db.js'
import { assertManualConnection } from './integration-registry.js'
import * as host from './mcp-borrowed.js'
import { mcpConfig } from './mcp-config.js'
import { fingerprint } from './mcp-host.js'
import * as identity from './mcp-identity.js'
import { credentialAccess } from './store/credential-access.js'
import { mcpHostServers, mcpMarks } from './store/mcp-host.js'
import { taskMcpChoices, mcpDefaults } from './store/mcp.js'
import { threadReaders } from './store/thread-readers.js'
import { channelThreads } from './store/thread-replies.js'
import { EA_AUTH } from './test-auth.js'
import { api, data, quietTask, slackWebhook } from './threads/test-slack-kit.js'
import { bridgeWebhook } from './threads/test-whatsapp-kit.js'

const URL = '/mcp/integration-status'
const status = async () => data<IntegrationStatus[]>(await api('GET', URL))
const program = (name: string, command: string) => ({ name, command, args: [], env: {}, cwd: null })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('integration setup', () => {
  it('only lets the user inspect account and webhook configuration', async () => {
    for (const url of [URL, '/mcp/integration-dependencies', '/whatsapp/installed-client']) {
      expect((await api('GET', url, undefined, EA_AUTH)).status).toBe(403)
    }
  })

  it('checks config identities and current host grants without starting the programs or returning secrets', async () => {
    const chat = program('chat', 'whatsapp-mcp')
    const custom = program('custom', 'slack-client')
    vi.spyOn(host, 'readHostConfig').mockReturnValue({
      mcpServers: {
        chat,
        custom,
        fake: { type: 'http', url: 'https://slack.com.other.example/mcp' },
        team: { type: 'http', url: 'https://mcp.slack.com/mcp', headers: { Authorization: 'do-not-show' } },
        mail: { type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' },
      },
      projects: { folder: { mcpServers: { local: program('local', 'whatsapp') } } },
    })
    await mcpMarks.set({
      name: 'custom',
      service: 'slack-client',
      fingerprint: fingerprint(custom),
      tools: null,
      fields: {},
    })
    const initial = await status()
    expect(initial).toMatchObject([
      {
        provider: 'gmail',
        servers: ['mail'],
        host_required: [],
        following: 0,
        replies: false,
        groups: false,
        dms: false,
        last_event_at: null,
      },
      {
        provider: 'slack',
        servers: ['team', 'custom'],
        host_required: [],
        following: 0,
        replies: false,
        groups: false,
        dms: false,
        last_event_at: null,
      },
      {
        provider: 'whatsapp',
        servers: [],
        host_required: ['chat'],
        following: 0,
        replies: false,
        groups: false,
        dms: false,
        last_event_at: null,
      },
    ])
    await mcpHostServers.set('chat', fingerprint(chat))
    expect(await status()).toContainEqual(
      expect.objectContaining({ provider: 'whatsapp', servers: ['chat'], host_required: [] }),
    )
    chat.command = 'new-whatsapp'
    custom.command = 'different'
    const changed = await status()
    expect(changed).toContainEqual(
      expect.objectContaining({ provider: 'whatsapp', servers: [], host_required: ['chat'] }),
    )
    expect(changed).toContainEqual(expect.objectContaining({ provider: 'slack', servers: ['team'] }))
  })

  it('keeps DM and group switches separate from the last inbound event', async () => {
    const team = await slackWebhook('main')
    const bridge = await bridgeWebhook('paired')
    const stamp = '2026-01-02T03:04:05.000Z'
    await channelThreads.setService(bridge.channel.id, 'whatsapp')
    await channelThreads.set(bridge.channel.id, { dms: true })
    await channelThreads.set(team.id, { replies: true })
    await channelThreads.sawMessage(team.id, stamp, '2026-01-02T02:04:05.000Z')
    await threadReaders.set('gmail', true, stamp)
    await threadReaders.ran('gmail', stamp, true, null)
    expect(await status()).toMatchObject([
      { provider: 'gmail', replies: true, last_event_at: stamp },
      { provider: 'slack', replies: true, groups: true, dms: false, last_event_at: stamp },
      { provider: 'whatsapp', replies: true, groups: false, dms: true, last_event_at: null },
    ])
  })

  it('counts follows per agent and service independently of delivery, excluding stopped and archived follows', async () => {
    const first = await quietTask()
    const second = await quietTask()
    const add = async (id: string, place: string) =>
      data<ListedThread>(await api('POST', `/tasks/${id}/threads`, { place }))
    const mail = '18c2f3a4b5c6d7e8'
    await add(first, mail)
    await add(second, mail)
    const chat = await add(first, '+90 555 123 4567')
    await add(second, 'https://acme.slack.com/archives/C0THREAD01/p1700000000000100')
    const counts = async () => (await status()).map((row) => row.following)
    expect(await counts()).toEqual([2, 1, 1])
    await data(await api('PUT', '/channels/mail-replies', { on: false }))
    expect(await counts()).toEqual([2, 1, 1])
    await data(await api('POST', `/tasks/${first}/threads/${String(chat.id)}/stop`))
    await sql`UPDATE task SET archived_at = ${now()} WHERE id = ${second}`
    expect(await counts()).toEqual([1, 0, 0])
  })

  it('adopts verified drivers without rewriting credentials, permissions or follows and rejects stale releases', async () => {
    const chat = program('whatsapp', 'whatsapp-mcp')
    const custom = program('slack-user', 'personal')
    const mail = {
      type: 'http',
      url: 'https://gmailmcp.googleapis.com/mcp/v1',
      headers: { Authorization: 'do-not-copy' },
    }
    const config = { mcpServers: { gmail: mail, whatsapp: chat, 'slack-user': custom } }
    const original = structuredClone(config)
    vi.spyOn(host, 'readHostConfig').mockReturnValue(config)
    vi.spyOn(identity, 'enabledPluginServers').mockReturnValue([
      ['plugin:slack:slack', { type: 'http', url: 'https://mcp.slack.com/mcp' }],
    ])
    await mcpHostServers.set('whatsapp', fingerprint(chat))
    await mcpMarks.set({
      name: 'slack-user',
      service: 'slack-client',
      fingerprint: fingerprint(custom),
      tools: null,
      fields: {},
    })
    const remove = vi.spyOn(mcpConfig, 'remove').mockResolvedValue({ name: 'gmail', scope: 'user' })
    const id = await quietTask()
    await taskMcpChoices.set(id, { gmail: true, whatsapp: false })
    await mcpDefaults.set('gmail', false)
    await credentialAccess.set(DEFAULT_PROFILE_ID, 'mcp', 'gmail', false)
    await data(await api('POST', `/tasks/${id}/threads`, { place: '18c2f3a4b5c6d7e8' }))
    const before = await sql`SELECT * FROM thread_follow`
    const choices = await taskMcpChoices.get(id)
    const initial = await status()
    const drivers = initial.flatMap((row) => row.drivers ?? [])
    expect(drivers.map((d) => d.name)).toEqual(['gmail', 'plugin:slack:slack', 'slack-user', 'whatsapp'])
    expect(drivers.every((d) => d.managed)).toBe(true)
    expect(JSON.stringify(initial)).not.toContain('do-not-copy')
    await expect(assertManualConnection((d) => d.source === 'plugin')).rejects.toThrow('managed in Integrations')
    for (const name of ['gmail', 'slack-user', 'whatsapp']) {
      expect((await api('DELETE', `/mcp/servers/${name}?scope=user`)).status).toBe(409)
    }
    expect(remove).not.toHaveBeenCalled()
    const url = '/mcp/integration-owner/gmail'
    const change = { provider: 'gmail', managed: false, revision: drivers[0]?.revision }
    expect((await api('PUT', url, change, EA_AUTH)).status).toBe(403)
    await data(await api('PUT', url, change))
    expect((await status())[0]?.drivers?.[0]?.managed).toBe(false)
    await data(await api('PUT', url, { ...change, managed: true }))
    expect(await status()).toEqual(initial)
    expect(config).toEqual(original)
    expect((await credentialAccess.of(DEFAULT_PROFILE_ID, 'mcp')).gmail).toBe(false)
    expect(await taskMcpChoices.get(id)).toEqual(choices)
    expect((await mcpDefaults.all()).gmail).toBe(false)
    expect(await sql`SELECT * FROM thread_follow`).toEqual(before)
    await data(await api('PUT', url, change))
    mail.url += '/changed'
    expect((await api('PUT', url, change)).status).toBe(409)
    expect((await status())[0]?.drivers?.[0]?.managed).toBe(true)
    expect(remove).not.toHaveBeenCalled()
  })
})
