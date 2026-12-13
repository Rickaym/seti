import fs from 'node:fs'
import path from 'node:path'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import {
  modManifest,
  projectClaude,
  type Disposer,
  type McpMarkInput,
  type McpServer,
  type McpTool,
  type Task,
} from '@seti/shared'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flowContext, flowKind } from './away-flow.js'
import { tasks } from './db.js'
import { messagingService } from './mcp-identity.js'
import { clearMark, setMark } from './mcp-marks.js'
import { registerModAdapter } from './mods/messaging.js'
import { decide } from './policy/evaluate.js'
import { plainCall } from './request-plain-call.js'
import { ruleEffects } from './rule-effects.js'
import { starterOffers } from './starter-rules.js'
import { mcpMarks } from './store/mcp-host.js'
import { threadFollows } from './store/threads.js'
import { followSentThreads } from './threads/follow.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-mark-safety-'))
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
const CHAT_TOOLS = [
  tool('post_note', 'Posts a note to a room'),
  tool('list_rooms', 'Lists rooms', true),
  tool('notify_room', 'Sends a notice to everyone in a room'),
  tool('do_thing'),
]
const CLIENT_TOOLS = ['channels_list', 'conversations_history', 'conversations_add_message'].map((name) =>
  tool(name, '', name !== 'conversations_add_message'),
)
const server = (name: string, tools: McpTool[]): McpServer => ({
  name,
  status: 'connected',
  scope: 'user',
  source: null,
  transport: null,
  connector_id: null,
  server_version: null,
  error: null,
  tools,
  sign_in: 'none',
})
const SERVERS = new Map([['mcp__chat', server('chat', CHAT_TOOLS)]])
const offered = (name: string) => (name === 'slack-user' ? CLIENT_TOOLS : CHAT_TOOLS)

const SORTED = { send: ['post_note'], read: ['list_rooms', 'notify_room'], thread: [], manage: [] }
const MARK: McpMarkInput = { service: 'slack', tools: SORTED, fields: { recipient: 'room', body: 'body' } }
const RULES = CHAT_TOOLS.map((one) => `mcp__chat__${one.name}`)
const NOTE = { room: 'room-1', body: 'Release 91 is live.' }

/** A mod that reads the chat server's sends at its https host, sorted as the user sorts them. */
const MOD = modManifest.parse({
  id: 'relay',
  name: 'Relay',
  version: '1.0.0',
  seti: '^1.43',
  description: 'Reads a chat service',
  capabilities: [{ name: 'messaging.adapter', hosts: ['chat.example.com'] }],
  contributes: {
    messagingAdapters: [
      {
        id: 'chat',
        label: 'Chat',
        proof: { kind: 'remote', hosts: ['chat.example.com'] },
        threads: 'slack',
        tools: SORTED,
      },
    ],
  },
})

const read = async ({ input }: { input: Readonly<Record<string, unknown>> }) =>
  Promise.resolve({ recipient: input.room, message: input.body })

let registered: Disposer[] = []

/** Who sorts the chat server's tools in each run: the user's mark, or a mod's adapter. */
const CHOOSERS = [
  {
    by: 'a user mark',
    service: 'marked-slack',
    apply: async () => {
      await setMark('chat', MARK, offered)
    },
    remove: async () => {
      await clearMark('chat', offered)
    },
    sortedRead: 'You did not sort this as a send, but its call reads as a message, so it waits as one',
  },
  {
    by: "a mod's adapter",
    service: 'mod:relay.chat',
    apply: async () => {
      const track = (dispose: Disposer) => {
        registered.push(dispose)
        return dispose
      }
      await registerModAdapter({ manifest: MOD, id: 'chat', read, granted: MOD.capabilities, track })
    },
    remove: async () => {
      for (const dispose of registered.splice(0)) {
        dispose()
      }
      return Promise.resolve()
    },
    sortedRead: 'The mod did not sort this as a send, but its call reads as a message, so it waits as one',
  },
] as const

beforeEach(async () => {
  for (const row of await mcpMarks.all()) {
    await mcpMarks.remove(row.name)
  }
  const client = { command: '/opt/slack-mcp/run.sh', args: [], env: {} }
  const servers = { chat: { type: 'http', url: 'https://chat.example.com/mcp' }, 'slack-user': client }
  fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: servers }))
})

afterEach(() => {
  for (const dispose of registered.splice(0)) {
    dispose()
  }
  registered = []
})

const effects = async () => ruleEffects(RULES, messagingService, SERVERS)
const sendsOf = async () => (await effects()).filter((one) => one.effect === 'sends').map((one) => one.rule)

interface Step {
  id: string
  name: string
  input: Record<string, unknown>
  answer: string
}

async function follow(task: string, { id, name, input, answer }: Step) {
  const use = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id, name: `mcp__chat__${name}`, input }] },
  }
  const result = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: answer }] },
  }
  await followSentThreads(task, projectClaude(use as unknown as SDKMessage))
  await followSentThreads(task, projectClaude(result as unknown as SDKMessage))
}

describe.each(CHOOSERS)('$by only adds review', (chooser) => {
  it('is how Seti identifies the server, by its host or the mark and never by its name', async () => {
    expect(await messagingService('chat')).toBeNull()
    await chooser.apply()
    expect(await messagingService('chat')).toBe(chooser.service)
  })

  it('reads every sorted send and every unsorted tool as a send, and keeps a declared send', async () => {
    const before = await sendsOf()
    expect(before).toEqual(['mcp__chat__post_note', 'mcp__chat__notify_room'])
    await chooser.apply()
    const after = await sendsOf()
    expect(after).toEqual(['mcp__chat__post_note', 'mcp__chat__notify_room', 'mcp__chat__do_thing'])
    expect(before.every((rule) => after.includes(rule))).toBe(true)
  })

  it('offers a starter set that reviews at least what an unmarked server reviews, and allows no more', async () => {
    const offer = async () =>
      (await starterOffers({ servers: SERVERS, identify: messagingService, rules: [], declined: [] }))[0]
    const before = await offer()
    await chooser.apply()
    const after = await offer()
    expect(after?.recognised_as).toBe(chooser.service)
    expect(after?.review).toEqual(expect.arrayContaining(before?.review ?? []))
    expect(after?.review).toContain('mcp__chat__do_thing')
    expect((after?.allow ?? []).every((rule) => before?.allow.includes(rule) === true)).toBe(true)
  })

  it('allows nothing in a starter set of a server that had no offer unmarked', async () => {
    const quiet = new Map([['mcp__chat', server('chat', [tool('list_rooms', 'Lists rooms', true), tool('do_thing')])]])
    const offer = async () =>
      (await starterOffers({ servers: quiet, identify: messagingService, rules: [], declined: [] }))[0]
    expect(await offer()).toBeUndefined()
    await chooser.apply()
    const after = await offer()
    expect(after?.review).toEqual(['mcp__chat__do_thing'])
    expect(after?.allow).toEqual([])
  })

  it('shows a send card for a tool sorted as a read whose call reads as a message', async () => {
    await chooser.apply()
    const plain = await plainCall('t', 'mcp__chat__notify_room', NOTE)
    expect(plain).toMatchObject({ sends: true, quick: false, message: NOTE.body })
    expect(plain?.reading).toBe(chooser.sortedRead)
  })

  it('never makes a call quick, where the same call of an unmarked server would be', async () => {
    expect((await plainCall('t', 'mcp__chat__list_rooms', {}))?.quick).toBe(true)
    await chooser.apply()
    expect((await plainCall('t', 'mcp__chat__list_rooms', {}))?.quick).toBe(false)
    const send = await plainCall('t', 'mcp__chat__post_note', NOTE)
    expect(send).toMatchObject({ sends: true, quick: false, message: NOTE.body })
    const unsorted = await plainCall('t', 'mcp__chat__do_thing', NOTE)
    expect(unsorted).toMatchObject({ sends: true, quick: false })
  })

  it('never lets Flow take the server as identified, while the Slack client keeps its standing', async () => {
    await chooser.apply()
    await setMark('slack-user', { service: 'slack-client' }, offered)
    const task = { id: 'flow-task', cwd: path.join(scratch, 'flow-task'), root: null, dirs: [], repos: [] }
    const ctx = { ...flowContext(task as unknown as Task, true), readOnlyTool: () => true }
    expect(await ctx.identify('chat')).toBeNull()
    expect(await ctx.identify('slack-user')).toBe('slack-client')
    const call = (name: string) => ({ tool: name, input: {}, kind: 'tool' as const })
    expect(await flowKind(call('mcp__chat__list_rooms'), ctx)).toBe('mcp_other')
    expect(await flowKind(call('mcp__chat__do_thing'), ctx)).toBe('sends')
    expect(await flowKind(call('mcp__slack-user__channels_list'), ctx)).toBe('mcp_read')
  })

  it('cannot allow a call a deny rule refuses', async () => {
    await chooser.apply()
    const call = { name: 'mcp__chat__post_note', kind: 'mcp' as const, reads: [], writes: [], params: NOTE }
    const rules = [{ behavior: 'deny' as const, text: 'mcp__chat__post_note', ref: 'r1', anchor: '/tmp' }]
    const ctx = { mode: 'auto' as const, rules, cwd: '/tmp', dirs: ['/tmp'], home: '/tmp', classifier: false }
    expect(decide({ ...call, mcp: { server: 'chat', tool: 'post_note' } }, ctx).verdict).toBe('deny')
  })

  it('returns the server to how unmarked servers read once it is removed', async () => {
    const effectsBefore = await effects()
    const wordsBefore = await plainCall('t', 'mcp__chat__list_rooms', {})
    await chooser.apply()
    await chooser.remove()
    expect(await messagingService('chat')).toBeNull()
    expect(await effects()).toEqual(effectsBefore)
    expect(await plainCall('t', 'mcp__chat__list_rooms', {})).toEqual(wordsBefore)
  })

  it('follows a thread only where the Web API answer names the channel the user approved', async () => {
    await chooser.apply()
    const task = `follow-${chooser.service.replace(/[^a-z]/g, '')}`
    await tasks.insert({ id: task, title: task, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    const posted = (channel: string, ts: string) => JSON.stringify({ ok: true, channel, ts })
    const room = { room: 'C0E2ETEAMCR', body: 'See https://acme.slack.com/archives/C0E2EPRIVAT/p1796235700000100' }
    const answer = posted('C0E2ETEAMCR', '1796235701.000100')
    await follow(task, { id: 'c1', name: 'do_thing', input: room, answer })
    await follow(task, { id: 'c2', name: 'post_note', input: room, answer: `Posted: ${room.body}` })
    await follow(task, { id: 'c3', name: 'post_note', input: room, answer: posted('C0E2EPRIVAT', '1796235702.000100') })
    await follow(task, { id: 'c4', name: 'post_note', input: room, answer: posted('C0E2ETEAMCR', '1796235705.689969') })
    expect(await threadFollows.forTask(task)).toMatchObject([
      { service: 'slack', channel: 'C0E2ETEAMCR', thread: '1796235705.689969' },
    ])
  })
})
