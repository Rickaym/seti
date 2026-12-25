import type { IntegrationStatus } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as host from './mcp-borrowed.js'
import { fingerprint } from './mcp-host.js'
import { mcpHostServers, mcpMarks } from './store/mcp-host.js'
import { threadReaders } from './store/thread-readers.js'
import { channelThreads } from './store/thread-replies.js'
import { EA_AUTH } from './test-auth.js'
import { api, data, slackWebhook } from './threads/test-slack-kit.js'
import { bridgeWebhook } from './threads/test-whatsapp-kit.js'

const URL = '/mcp/integration-status'
const status = async () => data<IntegrationStatus[]>(await api('GET', URL))
const program = (name: string, command: string) => ({ name, command, args: [], env: {}, cwd: null })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('integration setup', () => {
  it('only lets the user inspect account and webhook configuration', async () => {
    expect((await api('GET', URL, undefined, EA_AUTH)).status).toBe(403)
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
    expect(initial).toEqual([
      {
        provider: 'gmail',
        servers: ['mail'],
        host_required: [],
        replies: false,
        groups: false,
        dms: false,
        last_event_at: null,
      },
      {
        provider: 'slack',
        servers: ['team', 'custom'],
        host_required: [],
        replies: false,
        groups: false,
        dms: false,
        last_event_at: null,
      },
      {
        provider: 'whatsapp',
        servers: [],
        host_required: ['chat'],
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
})
