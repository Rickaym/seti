import {
  mcpToolName,
  messagingCallKind,
  provesHost,
  provesProgram,
  toolMatches,
  type MessagingTools,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { ruleEffects } from '../rule-effects.js'
import { adapterCallKind, messagingAdapter, messagingAdapters } from './registry.js'
import { WHATSAPP_ADAPTER } from './whatsapp.js'

const PERSON = '15550100001@s.whatsapp.net'
const GROUP = '120363000000000001@g.us'
const LINKED = '100000000000042@lid'

describe('tool patterns', () => {
  it('matches a name exactly, or with each star standing for any run', () => {
    expect(toolMatches('send_message', 'send_message')).toBe(true)
    expect(toolMatches('send_message', 'send_messages')).toBe(false)
    expect(toolMatches('send_*', 'send_file')).toBe(true)
    expect(toolMatches('*_message', 'post_message')).toBe(true)
    expect(toolMatches('chat_*_post', 'chat_thread_post')).toBe(true)
    expect(toolMatches('chat_*_post', 'chat_post')).toBe(false)
    expect(toolMatches('a*b*c', 'abc')).toBe(true)
    expect(toolMatches('a*b*c', 'acb')).toBe(false)
    expect(toolMatches('*', 'anything')).toBe(true)
  })

  it('reads a send before a thread fetch, a read or a change of the account that also matches', () => {
    const tools: MessagingTools = { send: ['post_*'], read: ['list_*'], thread: ['get_thread'], manage: ['*'] }
    expect(messagingCallKind(tools, 'post_reply')).toBe('send')
    expect(messagingCallKind(tools, 'get_thread')).toBe('thread')
    expect(messagingCallKind(tools, 'list_rooms')).toBe('read')
    expect(messagingCallKind(tools, 'save_draft')).toBe('manage')
    expect(messagingCallKind({ send: [], read: [], thread: [], manage: [] }, 'list_rooms')).toBeNull()
  })

  it("takes the tool's own name from an MCP tool name and nothing from any other", () => {
    expect(mcpToolName('mcp__chat__send_message')).toBe('send_message')
    expect(mcpToolName('mcp__chat__a__b')).toBe('a__b')
    expect(mcpToolName('Bash')).toBeUndefined()
  })
})

describe('server proofs', () => {
  it('proves a program by a word of its command line, in any case, and nothing else', () => {
    const proof = { kind: 'host_program', words: ['chatbridge'] } as const
    expect(provesProgram(proof, '/opt/ChatBridge/bin/run --port 1')).toBe(true)
    expect(provesProgram(proof, 'node server.js')).toBe(false)
    expect(provesProgram({ kind: 'host_program', words: [''] }, 'node server.js')).toBe(false)
    expect(provesProgram({ kind: 'marked' }, 'chatbridge')).toBe(false)
    expect(provesProgram({ kind: 'remote', hosts: ['chat.example'] }, 'chat.example')).toBe(false)
  })

  it('proves a remote server by its exact host, or a subdomain of a host written with a dot', () => {
    const proof = { kind: 'remote', hosts: ['chat.example.com', '.mail.example.com'] } as const
    expect(provesHost(proof, 'chat.example.com')).toBe(true)
    expect(provesHost(proof, 'CHAT.example.com')).toBe(true)
    expect(provesHost(proof, 'eu.chat.example.com')).toBe(false)
    expect(provesHost(proof, 'eu.mail.example.com')).toBe(true)
    expect(provesHost(proof, 'mail.example.com')).toBe(false)
    expect(provesHost(proof, 'notmail.example.com')).toBe(false)
    expect(provesHost(proof, 'chat.example.com.mirror.example')).toBe(false)
    expect(provesHost(proof, null)).toBe(false)
    expect(provesHost({ kind: 'host_program', words: ['chat.example.com'] }, 'chat.example.com')).toBe(false)
  })

  it("proves WhatsApp by its bridge's program, as Seti always has", () => {
    expect(provesProgram(WHATSAPP_ADAPTER.proof, 'uv run --directory /srv/whatsapp-mcp main.py')).toBe(true)
    expect(provesProgram(WHATSAPP_ADAPTER.proof, 'uv run --directory /srv/chat main.py')).toBe(false)
  })
})

describe('the registry', () => {
  it('finds the adapter of a service and none for others', () => {
    expect(messagingAdapters().map((adapter) => adapter.service)).toEqual([
      'whatsapp',
      'slack',
      'slack-client',
      'gmail',
    ])
    expect(messagingAdapter('whatsapp')).toBe(WHATSAPP_ADAPTER)
    expect(messagingAdapter(null)).toBeNull()
  })

  it('reads a WhatsApp call as a send, a read or neither by its tool; identity is proved apart', () => {
    expect(adapterCallKind(WHATSAPP_ADAPTER, 'mcp__any_name__send_message')).toBe('send')
    expect(adapterCallKind(WHATSAPP_ADAPTER, 'mcp__any_name__send_reaction')).toBe('send')
    expect(adapterCallKind(WHATSAPP_ADAPTER, 'mcp__any_name__list_chats')).toBe('read')
    expect(adapterCallKind(WHATSAPP_ADAPTER, 'mcp__any_name__delete_chat')).toBeNull()
    expect(adapterCallKind(WHATSAPP_ADAPTER, 'send_message')).toBeNull()
  })

  it.each(messagingAdapters())(
    'holds every send the $service adapter names: its rule reads as a send',
    async (adapter) => {
      const rules = adapter.tools.send.map((tool) => `mcp__bridge__${tool}`)
      const effects = await ruleEffects(rules, async () => Promise.resolve(adapter.service), new Map())
      expect(rules.length).toBeGreaterThan(0)
      expect(effects).toEqual(rules.map((rule) => ({ rule, effect: 'sends' })))
    },
  )

  it('holds no read, thread fetch or change of the account as a send', async () => {
    for (const adapter of messagingAdapters()) {
      const others = [...adapter.tools.read, ...adapter.tools.thread, ...adapter.tools.manage]
      const rules = others.filter((tool) => !tool.includes('*')).map((tool) => `mcp__bridge__${tool}`)
      expect(await ruleEffects(rules, async () => Promise.resolve(adapter.service), new Map())).toEqual([])
    }
  })
})

describe('the WhatsApp adapter', () => {
  it('extracts the chat, the quoted message and the text of a send', () => {
    expect(
      WHATSAPP_ADAPTER.sendFields({ recipient: PERSON, message: 'Hello', quoted_message_id: 'ABC123' }, 'send_message'),
    ).toEqual({ recipient: PERSON, thread: 'ABC123', body: { field: 'message', text: 'Hello' } })
    expect(
      WHATSAPP_ADAPTER.sendFields({ recipient: GROUP, media_path: '/x/a.png', caption: 'Look' }, 'send_file'),
    ).toEqual({
      recipient: GROUP,
      thread: null,
      body: { field: 'caption', text: 'Look' },
    })
    expect(WHATSAPP_ADAPTER.sendFields({ recipient: 42, message: '  ' }, 'send_message')).toEqual({
      recipient: null,
      thread: null,
      body: null,
    })
  })

  it('names the chats and people a call names, by JID', () => {
    expect(WHATSAPP_ADAPTER.namesIn({ recipient: '15550100001', quoted_sender_jid: GROUP, message: PERSON })).toEqual([
      PERSON,
      GROUP,
    ])
  })

  it('shows a learned name, else the number, else that the name is not known', () => {
    expect(WHATSAPP_ADAPTER.display(PERSON, 'Example\nperson')).toBe('Example person')
    expect(WHATSAPP_ADAPTER.display(PERSON, null)).toBe('+15550100001')
    expect(WHATSAPP_ADAPTER.display(GROUP, null)).toBe('a group (name not known)')
    expect(WHATSAPP_ADAPTER.display(LINKED, null)).toBe('a contact (name not known)')
    expect(WHATSAPP_ADAPTER.display('not-a-chat', null)).toBe('a chat (name not known)')
  })

  it('places a message send that ended well in its chat, and no reaction or failure', () => {
    const input = { recipient: GROUP, message: 'Hi', quoted_sender_jid: PERSON, mentions: ['15550100002'] }
    expect(WHATSAPP_ADAPTER.sentIn('send_message', input, '{"success":true}')).toEqual({
      container: GROUP,
      thread: GROUP,
      message: null,
      url: null,
      addressees: ['15550100001', '15550100002'],
    })
    expect(WHATSAPP_ADAPTER.sentIn('send_message', input, '{"success":false}')).toBeNull()
    expect(WHATSAPP_ADAPTER.sentIn('send_reaction', { recipient: GROUP, emoji: 'x' }, '{"success":true}')).toBeNull()
  })
})
