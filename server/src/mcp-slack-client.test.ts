import fs from 'node:fs'
import path from 'node:path'
import type { PermissionRequest } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { messagingService } from './mcp-identity.js'
import { isMarkedSlackClient, setSlackClient, slackClientStates } from './mcp-slack-client.js'
import { withFields } from './permission-edits.js'
import { answerFields } from './permission-text.js'
import { plainCall } from './request-plain-call.js'
import { auditEvents } from './store/audit.js'
import { mcpSlackClients } from './store/mcp-host.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-slack-client-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const CLIENT_TOOLS = ['channels_list', 'conversations_history', 'conversations_add_message', 'reactions_add']
const tools = (server: string) => (server === 'slack-user' || server === 'slack-mirror' ? CLIENT_TOOLS : ['search'])
const ENTRY = { command: '/opt/slack-mcp/run.sh', args: [], env: { SLACK_MCP_ADD_MESSAGE_TOOL: 'true' } }

function writeConfig(servers: Record<string, unknown>): void {
  fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: servers }))
}

const SEND = 'mcp__slack-user__conversations_add_message'
const UNKNOWN_READING = 'Read as a message to #team-core; Seti does not know this server'
const input = { channel_id: '#team-core', text: 'hi', content_type: 'text/plain' }

beforeEach(async () => {
  for (const row of await mcpSlackClients.all()) {
    await mcpSlackClients.remove(row.name)
  }
  writeConfig({ 'slack-user': ENTRY, 'slack-mirror': ENTRY, other: ENTRY })
})

describe('marking a server as your Slack', () => {
  it('offers the switch only for stdio servers with Slack-client tools, off by default', async () => {
    const states = await slackClientStates(undefined, tools)
    expect(states).toEqual([
      { name: 'slack-user', state: 'off' },
      { name: 'slack-mirror', state: 'off' },
    ])
    expect(await messagingService('slack-user')).toBeNull()
    expect((await plainCall('t', SEND, input))?.reading).toBe(UNKNOWN_READING)
  })

  it('words the marked server as Slack and leaves an unmarked look-alike generic', async () => {
    await setSlackClient('slack-user', true, tools)
    expect(await messagingService('slack-user')).toBe('slack-client')
    expect(await messagingService('slack-mirror')).toBeNull()
    expect((await plainCall('t', SEND, input))?.actions[0]?.text).toBe('Send to #team-core')
    const mirror = await plainCall('t', 'mcp__slack-mirror__conversations_add_message', input)
    expect(mirror?.reading).toBe(UNKNOWN_READING)
    const { text, ...rest } = input
    const misnamed = { ...rest, payload: text }
    expect((await plainCall('t', SEND, misnamed))?.denyNote).toContain('no "payload" argument')
    expect((await plainCall('t', 'mcp__slack-mirror__conversations_add_message', misnamed))?.denyNote).toBeUndefined()
    const marked = await auditEvents.latest('mcp.slack_client_changed')
    expect(marked?.summary).toBe('Marked MCP server slack-user as your Slack')
  })

  it('drops the mark when the command, arguments or variable names change, until marked again', async () => {
    await setSlackClient('slack-user', true, tools)
    writeConfig({ 'slack-user': { ...ENTRY, command: '/opt/other/run.sh' } })
    expect(await isMarkedSlackClient('slack-user')).toBe(false)
    expect(await slackClientStates(undefined, tools)).toEqual([{ name: 'slack-user', state: 'changed' }])
    writeConfig({ 'slack-user': { ...ENTRY, env: { ...ENTRY.env, EXTRA: 'x' } } })
    expect(await messagingService('slack-user')).toBeNull()
    await setSlackClient('slack-user', true, tools)
    expect(await isMarkedSlackClient('slack-user')).toBe(true)
  })

  it('refuses a server without the tools, one outside the user config, and agents', async () => {
    await expect(setSlackClient('other', true, tools)).rejects.toThrow(/offers Slack's tools/)
    await expect(setSlackClient('nowhere', true, tools)).rejects.toThrow(/user config/)
    const agent = { id: 'a1', title: 'Agent', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setSlackClient('slack-user', true, tools))).rejects.toThrow()
    expect(await mcpSlackClients.all()).toEqual([])
  })
})

describe("editing a marked client's message in place", () => {
  it('replaces only the text and keeps every other argument as the agent sent it', async () => {
    await setSlackClient('slack-user', true, tools)
    const original = { ...input, thread_ts: '1796230000.000100' }
    const plain = await plainCall('t', SEND, original)
    expect(plain?.edit?.field).toBe('text')
    const request = { tool_name: SEND, task_id: 't', editable: true, plain } as unknown as PermissionRequest
    const fields = await answerFields(request, original, { decision: 'allow', text: 'hi all' })
    expect(fields).toEqual({ text: 'hi all' })
    expect(withFields(original, fields, [])).toEqual({ ...original, text: 'hi all' })
  })
})
