import { provesHost } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { GMAIL_ADAPTER } from './gmail.js'
import { adapterCallKind } from './registry.js'

const kind = (tool: string) => adapterCallKind(GMAIL_ADAPTER, `mcp__any_name__${tool}`)

describe('the Gmail adapter', () => {
  it("is proved by Google's Gmail MCP host alone", () => {
    expect(provesHost(GMAIL_ADAPTER.proof, 'gmailmcp.googleapis.com')).toBe(true)
    expect(provesHost(GMAIL_ADAPTER.proof, 'drivemcp.googleapis.com')).toBe(false)
    expect(provesHost(GMAIL_ADAPTER.proof, 'gmailmcp.googleapis.com.mirror.example')).toBe(false)
  })

  it('holds a send, a reply and a forward as sends, and a draft, a label or the trash as none', () => {
    expect(['send_message', 'reply', 'forward'].map(kind)).toEqual(['send', 'send', 'send'])
    expect(['create_draft', 'update_draft', 'create_filter', 'trash_thread', 'label_message'].map(kind)).toEqual([
      'manage',
      'manage',
      'manage',
      'manage',
      'manage',
    ])
    expect(kind('get_thread')).toBe('thread')
    expect(kind('search_threads')).toBe('read')
    expect(kind('delete_everything')).toBeNull()
  })

  it("extracts an email's recipients, subject, copies, thread and text", () => {
    const mail = {
      to: ['ada@example.com', 'bo@example.com'],
      cc: ['cy@example.com'],
      bcc: ['di@example.com'],
      subject: 'Plans',
      body: 'Hello',
      replyThreadId: '19ae4c0f00000001',
    }
    expect(GMAIL_ADAPTER.sendFields(mail, 'send_message')).toEqual({
      recipient: 'ada@example.com, bo@example.com',
      thread: '19ae4c0f00000001',
      body: { field: 'body', text: 'Hello' },
      subject: 'Plans',
      copies: ['cy@example.com', 'di@example.com'],
    })
    expect(GMAIL_ADAPTER.sendFields({ messageId: '19ae4c0f00000002', body: 'Yes' }, 'mcp__mail__reply')).toEqual({
      recipient: null,
      thread: '19ae4c0f00000002',
      body: { field: 'body', text: 'Yes' },
    })
    const forward = { to: ['ada@example.com'], messageId: '19ae4c0f00000003', forwardText: 'FYI' }
    expect(GMAIL_ADAPTER.sendFields(forward, 'forward')).toEqual({
      recipient: 'ada@example.com',
      thread: null,
      body: { field: 'forwardText', text: 'FYI' },
    })
  })

  it('learns no names, and shows an address as written', () => {
    expect(GMAIL_ADAPTER.namesIn({ to: ['ada@example.com'] })).toEqual([])
    expect(GMAIL_ADAPTER.display('ada@example.com', null)).toBe('ada@example.com')
  })

  it('places a send in the thread its answer names, and nothing for a draft or an answer with none', () => {
    const answer = JSON.stringify({ result: { id: '19ae4c0f00000004', threadId: '19ae4c0f00000005' } })
    expect(GMAIL_ADAPTER.sentIn('reply', {}, answer)).toEqual({
      container: '19ae4c0f00000005',
      thread: '19ae4c0f00000005',
      message: '19ae4c0f00000004',
      url: null,
      addressees: [],
    })
    expect(GMAIL_ADAPTER.sentIn('create_draft', {}, answer)).toBeNull()
    expect(GMAIL_ADAPTER.sentIn('send_message', {}, 'Sent.')).toBeNull()
    expect(GMAIL_ADAPTER.sentIn('send_message', {}, JSON.stringify({ id: '19ae4c0f00000004' }))).toBeNull()
  })

  it('words a read in the generic form and a send as an email', async () => {
    const read = await GMAIL_ADAPTER.words({ taskId: 't', tool: 'mcp__mail__search_threads', input: { query: 'x' } })
    expect(read).toMatchObject({ accounted: false })
    const input = { to: ['ada@example.com'], subject: 'Plans', body: 'Hello' }
    const sent = await GMAIL_ADAPTER.words({ taskId: 't', tool: 'mcp__mail__send_message', input })
    expect(sent).toMatchObject({ actions: [{ text: 'Email ada@example.com' }], sends: true })
  })
})
