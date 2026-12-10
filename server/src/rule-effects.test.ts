import type { McpServer, McpTool } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import type { MessagingService } from './mcp-identity.js'
import { ruleEffects } from './rule-effects.js'

const tool = (name: string, destructive: boolean): McpTool => ({
  name,
  description: '',
  read_only: false,
  destructive,
  open_world: true,
})

const files: McpServer = {
  name: 'files',
  status: 'connected',
  scope: 'user',
  source: null,
  transport: null,
  connector_id: null,
  server_version: null,
  error: null,
  tools: [tool('remove_file', true), tool('rename_file', false)],
  sign_in: 'none',
}

const SERVICES: Record<string, MessagingService> = { chat: 'slack', phone: 'whatsapp', mail: 'gmail' }
const identify = async (server: string) => Promise.resolve(SERVICES[server] ?? null)
const servers = new Map([['mcp__files', files]])

describe('ruleEffects', () => {
  it('marks sends from the Slack and WhatsApp entries, and deletes from annotations', async () => {
    const rules = [
      'mcp__chat__slack_send_message',
      'mcp__chat__slack_send_message_draft',
      'mcp__chat__slack_read_channel',
      'mcp__phone__send_message',
      'mcp__phone__list_chats',
      'mcp__files__remove_file',
      'mcp__files__rename_file',
    ]
    expect(await ruleEffects(rules, identify, servers)).toEqual([
      { rule: 'mcp__chat__slack_send_message', effect: 'sends' },
      { rule: 'mcp__phone__send_message', effect: 'sends' },
      { rule: 'mcp__files__remove_file', effect: 'deletes' },
    ])
  })

  it('marks a send that a listed tool of an unrecognised server declares', async () => {
    const pager: McpServer = { ...files, name: 'pager', tools: [tool('send_sms', false), tool('list_numbers', false)] }
    const listed = new Map([...servers, ['mcp__pager', pager]])
    const rules = ['mcp__pager__send_sms', 'mcp__pager__list_numbers', 'mcp__unlisted__send_sms']
    expect(await ruleEffects(rules, identify, listed)).toEqual([{ rule: 'mcp__pager__send_sms', effect: 'sends' }])
  })

  it('leaves tools nothing tells about unmarked, whatever their names say', async () => {
    const gmail = ['mcp__gmail__send_message', 'mcp__gmail__trash_thread', 'mcp__gmail__forward']
    expect(await ruleEffects(gmail, identify, servers)).toEqual([])
  })

  it("marks Gmail's send, reply and forward as sends on the server known as Gmail", async () => {
    const rules = ['mcp__mail__send_message', 'mcp__mail__reply', 'mcp__mail__forward', 'mcp__mail__create_draft']
    expect(await ruleEffects(rules, identify, servers)).toEqual([
      { rule: 'mcp__mail__send_message', effect: 'sends' },
      { rule: 'mcp__mail__reply', effect: 'sends' },
      { rule: 'mcp__mail__forward', effect: 'sends' },
    ])
  })

  it('does not mark a lookalike Slack tool on a server not known as Slack, or a non-MCP rule', async () => {
    expect(await ruleEffects(['mcp__other__slack_send_message', 'Bash(rm:*)', 'mcp__chat'], identify, servers)).toEqual(
      [],
    )
  })
})
