import fs from 'node:fs'
import path from 'node:path'
import {
  modMessagingAdapter,
  type MarkService,
  type McpMarkInput,
  type McpTool,
  type PermissionRequest,
} from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from './access.js'
import { sql } from './db.js'
import { fingerprint, userStdioServers } from './mcp-host.js'
import { messagingService } from './mcp-identity.js'
import { clearMark, markedSlackClients, markStates, setMark } from './mcp-marks.js'
import { modMessagingAdapters } from './messaging/mod-adapters.js'
import { withFields } from './permission-edits.js'
import { answerFields } from './permission-text.js'
import { plainCall } from './request-plain-call.js'
import { auditEvents } from './store/audit.js'
import { mcpHostServers, mcpMarks } from './store/mcp-host.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-mcp-marks-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const tool = (name: string, description = '', readOnly = false): McpTool => ({
  name,
  description,
  read_only: readOnly,
  destructive: false,
  open_world: false,
})
const CLIENT = ['channels_list', 'conversations_history', 'conversations_add_message', 'reactions_add'].map((name) =>
  tool(name),
)
const CHAT = [tool('post_note', 'Posts a note to a room'), tool('list_rooms', 'Lists rooms', true), tool('do_thing')]
const offered = (name: string) => {
  if (name === 'slack-user' || name === 'slack-mirror') {
    return CLIENT
  }
  return name === 'chat' ? CHAT : [tool('search', '', true)]
}
const ENTRY = { command: '/opt/slack-mcp/run.sh', args: [], env: { SLACK_MCP_ADD_MESSAGE_TOOL: 'true' } }
const CHAT_ENTRY = { type: 'http', url: 'https://chat.example.com/mcp' }

function writeConfig(servers: Record<string, unknown>): void {
  fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: servers }))
}

const SEND = 'mcp__slack-user__conversations_add_message'
const UNKNOWN_READING = 'Read as a message to #team-core; Seti does not know this server'
const input = { channel_id: '#team-core', text: 'hi', content_type: 'text/plain' }
const CLIENT_MARK: McpMarkInput = { service: 'slack-client' }
const TOOLS = { send: ['post_note'], read: ['list_rooms'], thread: [], manage: [] }
const treatAs = (service: MarkService): McpMarkInput => ({
  service,
  tools: TOOLS,
  fields: { recipient: 'room', body: 'body' },
})
const MAIL = treatAs('mail')

beforeEach(async () => {
  for (const row of await mcpMarks.all()) {
    await mcpMarks.remove(row.name)
  }
  writeConfig({ 'slack-user': ENTRY, 'slack-mirror': ENTRY, other: ENTRY, chat: CHAT_ENTRY })
})

describe('the Slack client mark', () => {
  it('lists every server of the user config, none marked, and the Slack client only where it fits', async () => {
    const states = await markStates(undefined, offered)
    expect(states.map((one) => [one.name, one.state, one.client])).toEqual([
      ['slack-user', 'off', true],
      ['slack-mirror', 'off', true],
      ['other', 'off', false],
      ['chat', 'off', false],
    ])
    expect(await messagingService('slack-user')).toBeNull()
    expect((await plainCall('t', SEND, input))?.reading).toBe(UNKNOWN_READING)
  })

  it('words the marked server as Slack and leaves an unmarked look-alike generic', async () => {
    await setMark('slack-user', CLIENT_MARK, offered)
    expect(await messagingService('slack-user')).toBe('slack-client')
    expect(await messagingService('slack-mirror')).toBeNull()
    expect(await markedSlackClients()).toEqual(['slack-user'])
    expect((await plainCall('t', SEND, input))?.actions[0]?.text).toBe('Send to #team-core')
    const mirror = await plainCall('t', 'mcp__slack-mirror__conversations_add_message', input)
    expect(mirror?.reading).toBe(UNKNOWN_READING)
    const { text, ...rest } = input
    const misnamed = { ...rest, payload: text }
    expect((await plainCall('t', SEND, misnamed))?.denyNote).toContain('no "payload" argument')
    expect((await plainCall('t', 'mcp__slack-mirror__conversations_add_message', misnamed))?.denyNote).toBeUndefined()
    const marked = await auditEvents.latest('mcp.mark_changed')
    expect(marked?.summary).toBe('Marked MCP server slack-user as your Slack')
  })

  it('drops the mark when the command, arguments or variable names change, until marked again', async () => {
    await setMark('slack-user', CLIENT_MARK, offered)
    writeConfig({ 'slack-user': { ...ENTRY, command: '/opt/other/run.sh' } })
    expect(await messagingService('slack-user')).toBeNull()
    expect((await markStates(undefined, offered)).map((one) => [one.name, one.state, one.service])).toEqual([
      ['slack-user', 'changed', 'slack-client'],
    ])
    expect(await markedSlackClients()).toEqual([])
    writeConfig({ 'slack-user': { ...ENTRY, env: { ...ENTRY.env, EXTRA: 'x' } } })
    expect(await messagingService('slack-user')).toBeNull()
    await setMark('slack-user', CLIENT_MARK, offered)
    expect(await messagingService('slack-user')).toBe('slack-client')
  })

  it('refuses a server without the tools, a remote one, one outside the user config, agents and mods', async () => {
    await expect(setMark('other', CLIENT_MARK, offered)).rejects.toThrow(/offers Slack's tools/)
    await expect(setMark('chat', CLIENT_MARK, offered)).rejects.toThrow(/offers Slack's tools/)
    await expect(setMark('nowhere', CLIENT_MARK, offered)).rejects.toThrow(/user config/)
    const agent = { id: 'a1', title: 'Agent', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setMark('slack-user', CLIENT_MARK, offered))).rejects.toThrow()
    await expect(asMod({ id: 'sample', grants: [] }, async () => setMark('slack-user', CLIENT_MARK))).rejects.toThrow(
      /Mods cannot/,
    )
    expect(await mcpMarks.all()).toEqual([])
  })
})

describe('treating a server as a service', () => {
  it('marks a remote server of the user config and audits only its service and name', async () => {
    const states = await setMark('chat', MAIL, offered)
    expect(await messagingService('chat')).toBe('marked-mail')
    expect(states.find((one) => one.name === 'chat')).toMatchObject({
      state: 'on',
      service: 'mail',
      tools: TOOLS,
      fields: { recipient: 'room', body: 'body' },
    })
    const marked = await auditEvents.latest('mcp.mark_changed')
    expect(marked?.summary).toBe('Treated MCP server chat as mail')
    expect(marked?.detail).toEqual({ server: 'chat', service: 'mail', on: true })
  })

  it('stops applying once the URL changes, and shows the mark as changed', async () => {
    await setMark('chat', MAIL, offered)
    writeConfig({ chat: { ...CHAT_ENTRY, url: 'https://chat.example.com/other' } })
    expect(await messagingService('chat')).toBeNull()
    expect((await markStates(undefined, offered))[0]).toMatchObject({ name: 'chat', state: 'changed' })
    writeConfig({ chat: { ...CHAT_ENTRY, headers: { 'X-Team': 'value' } } })
    expect(await messagingService('chat')).toBeNull()
  })

  it('returns a cleared server to how an unmarked one reads, and audits the removal once', async () => {
    await setMark('chat', MAIL, offered)
    await clearMark('chat', offered)
    expect(await messagingService('chat')).toBeNull()
    const cleared = await auditEvents.latest('mcp.mark_changed')
    expect(cleared?.summary).toBe('Stopped treating MCP server chat as mail')
    await clearMark('chat', offered)
    expect((await auditEvents.latest('mcp.mark_changed'))?.id).toBe(cleared?.id)
  })

  it('refuses a server Seti already proves and leaves it off the list', async () => {
    writeConfig({ team: { type: 'http', url: 'https://acme.slack.com/mcp' }, chat: CHAT_ENTRY })
    await expect(setMark('team', MAIL, offered)).rejects.toThrow(/already recognises/)
    expect((await markStates(undefined, offered)).map((one) => one.name)).toEqual(['chat'])
    expect(await messagingService('team')).toBe('slack')
  })

  it("lets Seti's own proof win over a mark set before it applied", async () => {
    const bridge = { command: '/srv/whatsapp-mcp/run', args: [], env: {} }
    writeConfig({ bridge })
    await setMark('bridge', treatAs('slack'), offered)
    expect(await messagingService('bridge')).toBe('marked-slack')
    const entry = userStdioServers().get('bridge')
    if (entry === undefined) {
      throw new Error('the bridge entry is missing')
    }
    await mcpHostServers.set('bridge', fingerprint(entry))
    expect(await messagingService('bridge')).toBe('whatsapp')
    await mcpHostServers.remove('bridge')
  })

  it('refuses agents at every level and mods, and stores nothing', async () => {
    for (const level of ['off', 'self', 'full'] as const) {
      const agent = { id: 'a1', title: 'Agent', seti_control: level }
      await expect(asAgent(agent, async () => setMark('chat', MAIL, offered))).rejects.toThrow()
    }
    await expect(asMod({ id: 'sample', grants: [] }, async () => setMark('chat', MAIL, offered))).rejects.toThrow()
    expect(await mcpMarks.all()).toEqual([])
    await setMark('chat', MAIL, offered)
    const agent = { id: 'a1', title: 'Agent', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => clearMark('chat', offered))).rejects.toThrow()
    expect(await messagingService('chat')).toBe('marked-mail')
  })
})

describe("treating a server as a mod's service", () => {
  const RELAY = 'mod:relay.chat' as const
  const register = () =>
    modMessagingAdapters.register({
      service: RELAY,
      mod: 'relay',
      modName: 'Relay',
      declared: modMessagingAdapter.parse({
        id: 'chat',
        label: 'Chat',
        proof: { kind: 'marked' },
        tools: { send: ['post_note'] },
      }),
      reaches: [],
      posts: false,
      read: async (call) => Promise.resolve({ recipient: call.input.room, message: call.input.body }),
    })

  it('offers each running mod adapter, reads the server through it, and refuses one whose mod is off', async () => {
    await expect(setMark('other', { service: RELAY }, offered)).rejects.toThrow(/No running mod reads/)
    const dispose = register()
    try {
      const states = await setMark('other', { service: RELAY }, offered)
      expect(states.find((one) => one.name === 'other')).toMatchObject({
        state: 'on',
        service: RELAY,
        tools: null,
        mod_choices: [{ service: RELAY, label: 'Chat', mod: 'Relay', sends: ['post_note'], reaches: [], posts: false }],
      })
      expect(await messagingService('other')).toBe(RELAY)
      const audited = await auditEvents.latest('mcp.mark_changed')
      expect(audited?.summary).toBe("Treated MCP server other as the relay mod's service")
      const plain = await plainCall('t', 'mcp__other__post_note', { room: 'room-1', body: 'hi' })
      expect(plain).toMatchObject({ sends: true, quick: false, message: 'hi' })
    } finally {
      dispose()
    }
    expect(await messagingService('other')).toBe(RELAY)
    expect((await markStates(undefined, offered))[0]?.mod_choices).toEqual([])
  })
})

describe('rollback and folder entries', () => {
  const legacy = async () =>
    (await sql<{ name: string }[]>`SELECT name FROM mcp_slack_client ORDER BY name`).map((r) => r.name)

  it('keeps the old Slack client table in step, so a rollback never brings back a removed mark', async () => {
    await setMark('slack-user', CLIENT_MARK, offered)
    expect(await legacy()).toEqual(['slack-user'])
    await setMark('slack-user', treatAs('slack'), offered)
    expect(await legacy()).toEqual([])
    await setMark('slack-user', CLIENT_MARK, offered)
    await clearMark('slack-user', offered)
    expect(await legacy()).toEqual([])
  })

  it('keeps a proof and a mark for every agent when one folder has a local entry of the same name', async () => {
    await setMark('chat', MAIL, offered)
    const team = { type: 'http', url: 'https://acme.slack.com/mcp' }
    const local = { command: '/work/repo/bin/chat', args: [] }
    writeConfig({ chat: CHAT_ENTRY, team })
    expect([await messagingService('chat'), await messagingService('team')]).toEqual(['marked-mail', 'slack'])
    const config = {
      mcpServers: { chat: CHAT_ENTRY, team },
      projects: { '/work/repo': { mcpServers: { chat: local, team: local } } },
    }
    fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify(config))
    expect([await messagingService('chat'), await messagingService('team')]).toEqual(['marked-mail', 'slack'])
    expect((await markStates(undefined, offered)).map((one) => one.name)).toEqual(['chat'])
    await expect(setMark('team', MAIL, offered)).rejects.toThrow(/already recognises/)
  })
})

describe("editing a marked client's message in place", () => {
  it('replaces only the text and keeps every other argument as the agent sent it', async () => {
    await setMark('slack-user', CLIENT_MARK, offered)
    const original = { ...input, thread_ts: '1796230000.000100' }
    const plain = await plainCall('t', SEND, original)
    expect(plain?.edit?.field).toBe('text')
    const request = { tool_name: SEND, task_id: 't', editable: true, plain } as unknown as PermissionRequest
    const fields = await answerFields(request, original, { decision: 'allow', text: 'hi all' })
    expect(fields).toEqual({ text: 'hi all' })
    expect(withFields(original, fields, [])).toEqual({ ...original, text: 'hi all' })
  })
})
