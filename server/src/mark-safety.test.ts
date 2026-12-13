import fs from 'node:fs'
import path from 'node:path'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { projectClaude, type McpMarkInput, type McpServer, type McpTool, type Task } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flowContext, flowKind } from './away-flow.js'
import { tasks } from './db.js'
import { messagingService } from './mcp-identity.js'
import { clearMark, setMark } from './mcp-marks.js'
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

const MARK: McpMarkInput = {
  service: 'slack',
  tools: { send: ['post_note'], read: ['list_rooms', 'notify_room'], thread: [], manage: [] },
  fields: { recipient: 'room', body: 'body' },
}
const RULES = CHAT_TOOLS.map((one) => `mcp__chat__${one.name}`)
const NOTE = { room: 'room-1', body: 'Release 91 is live.' }

beforeEach(async () => {
  for (const row of await mcpMarks.all()) {
    await mcpMarks.remove(row.name)
  }
  const client = { command: '/opt/slack-mcp/run.sh', args: [], env: {} }
  const servers = { chat: { type: 'http', url: 'https://chat.example.com/mcp' }, 'slack-user': client }
  fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: servers }))
})

const effects = async () => ruleEffects(RULES, messagingService, SERVERS)
const sendsOf = async () => (await effects()).filter((one) => one.effect === 'sends').map((one) => one.rule)

describe('a mark only adds review', () => {
  it('reads every sorted send and every unsorted tool as a send, and keeps a declared send', async () => {
    const before = await sendsOf()
    expect(before).toEqual(['mcp__chat__post_note', 'mcp__chat__notify_room'])
    await setMark('chat', MARK, offered)
    const after = await sendsOf()
    expect(after).toEqual(['mcp__chat__post_note', 'mcp__chat__notify_room', 'mcp__chat__do_thing'])
    expect(before.every((rule) => after.includes(rule))).toBe(true)
  })

  it('offers a starter set that reviews at least what an unmarked server reviews, and allows no more', async () => {
    const offer = async () =>
      (await starterOffers({ servers: SERVERS, identify: messagingService, rules: [], declined: [] }))[0]
    const before = await offer()
    await setMark('chat', MARK, offered)
    const after = await offer()
    expect(after?.recognised_as).toBe('marked-slack')
    expect(after?.review).toEqual(expect.arrayContaining(before?.review ?? []))
    expect(after?.review).toContain('mcp__chat__do_thing')
    expect((after?.allow ?? []).every((rule) => before?.allow.includes(rule) === true)).toBe(true)
  })

  it('allows nothing in a starter set of a marked server that had no offer unmarked', async () => {
    const quiet = new Map([['mcp__chat', server('chat', [tool('list_rooms', 'Lists rooms', true), tool('do_thing')])]])
    const offer = async () =>
      (await starterOffers({ servers: quiet, identify: messagingService, rules: [], declined: [] }))[0]
    expect(await offer()).toBeUndefined()
    await setMark('chat', MARK, offered)
    const after = await offer()
    expect(after?.review).toEqual(['mcp__chat__do_thing'])
    expect(after?.allow).toEqual([])
  })

  it('shows a send card for a tool sorted as a read whose call reads as a message', async () => {
    await setMark('chat', MARK, offered)
    const plain = await plainCall('t', 'mcp__chat__notify_room', NOTE)
    expect(plain).toMatchObject({ sends: true, quick: false, message: NOTE.body })
    expect(plain?.reading).toBe('You did not sort this as a send, but its call reads as a message, so it waits as one')
  })

  it('never makes a call quick, where the same call of an unmarked server would be', async () => {
    expect((await plainCall('t', 'mcp__chat__list_rooms', {}))?.quick).toBe(true)
    await setMark('chat', MARK, offered)
    expect((await plainCall('t', 'mcp__chat__list_rooms', {}))?.quick).toBe(false)
    const send = await plainCall('t', 'mcp__chat__post_note', NOTE)
    expect(send).toMatchObject({ sends: true, quick: false, message: NOTE.body })
    const unsorted = await plainCall('t', 'mcp__chat__do_thing', NOTE)
    expect(unsorted).toMatchObject({ sends: true, quick: false })
  })

  it('never lets Flow take the marked server as identified, while the Slack client keeps its standing', async () => {
    await setMark('chat', MARK, offered)
    await setMark('slack-user', { service: 'slack-client' }, offered)
    const task = {
      id: 'flow-task',
      cwd: path.join(scratch, 'flow-task'),
      root: null,
      dirs: [],
      repos: [],
    } as unknown as Task
    const ctx = { ...flowContext(task, true), readOnlyTool: () => true }
    expect(await ctx.identify('chat')).toBeNull()
    expect(await ctx.identify('slack-user')).toBe('slack-client')
    const call = (name: string) => ({ tool: name, input: {}, kind: 'tool' as const })
    expect(await flowKind(call('mcp__chat__list_rooms'), ctx)).toBe('mcp_other')
    expect(await flowKind(call('mcp__chat__do_thing'), ctx)).toBe('sends')
    expect(await flowKind(call('mcp__slack-user__channels_list'), ctx)).toBe('mcp_read')
  })

  it('cannot allow a call a deny rule refuses', async () => {
    await setMark('chat', MARK, offered)
    const call = { name: 'mcp__chat__post_note', kind: 'mcp' as const, reads: [], writes: [], params: NOTE }
    const rules = [{ behavior: 'deny' as const, text: 'mcp__chat__post_note', ref: 'r1', anchor: '/tmp' }]
    const ctx = { mode: 'auto' as const, rules, cwd: '/tmp', dirs: ['/tmp'], home: '/tmp', classifier: false }
    expect(decide({ ...call, mcp: { server: 'chat', tool: 'post_note' } }, ctx).verdict).toBe('deny')
  })

  it('returns the server to how unmarked servers read once the mark is removed', async () => {
    const effectsBefore = await effects()
    const wordsBefore = await plainCall('t', 'mcp__chat__list_rooms', {})
    await setMark('chat', MARK, offered)
    await clearMark('chat', offered)
    expect(await messagingService('chat')).toBeNull()
    expect(await effects()).toEqual(effectsBefore)
    expect(await plainCall('t', 'mcp__chat__list_rooms', {})).toEqual(wordsBefore)
  })

  it('follows a thread only where the Web API answer names the channel the user approved', async () => {
    await setMark('chat', MARK, offered)
    const task = 'mark-follow-task'
    await tasks.insert({ id: task, title: task, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    const call = async (id: string, name: string, input: Record<string, unknown>, answer: string) => {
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
    const posted = (channel: string, ts: string) => JSON.stringify({ ok: true, channel, ts })
    const room = { room: 'C0E2ETEAMCR', body: 'See https://acme.slack.com/archives/C0E2EPRIVAT/p1796235700000100' }
    await call('c1', 'do_thing', room, posted('C0E2ETEAMCR', '1796235701.000100'))
    await call('c2', 'post_note', room, `Posted: ${room.body}`)
    await call('c3', 'post_note', room, posted('C0E2EPRIVAT', '1796235702.000100'))
    await call('c4', 'post_note', room, posted('C0E2ETEAMCR', '1796235705.689969'))
    expect(await threadFollows.forTask(task)).toMatchObject([
      { service: 'slack', channel: 'C0E2ETEAMCR', thread: '1796235705.689969' },
    ])
  })
})
