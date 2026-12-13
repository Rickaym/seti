import { provesHost } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { adapterCallKind } from './registry.js'
import { SLACK_ADAPTER, SLACK_CLIENT_ADAPTER } from './slack.js'

const CHANNEL = 'C0PROJ1234'
const LINK = 'https://acme.slack.com/archives/C0PROJ1234/p1700000000000100'
const kind = (tool: string) => adapterCallKind(SLACK_ADAPTER, `mcp__any_name__${tool}`)
const clientKind = (tool: string) => adapterCallKind(SLACK_CLIENT_ADAPTER, `mcp__any_name__${tool}`)

describe("the adapter of Slack's own server", () => {
  it('is proved by an https host on slack.com, never by a look-alike', () => {
    expect(provesHost(SLACK_ADAPTER.proof, 'slack.com')).toBe(true)
    expect(provesHost(SLACK_ADAPTER.proof, 'mcp.slack.com')).toBe(true)
    expect(provesHost(SLACK_ADAPTER.proof, 'notslack.com')).toBe(false)
    expect(provesHost(SLACK_ADAPTER.proof, 'slack.com.mirror.example')).toBe(false)
    expect(SLACK_ADAPTER.threadService).toBe('slack')
  })

  it('holds a message, a schedule and an upload as sends, and a draft as no send', () => {
    expect(kind('slack_send_message')).toBe('send')
    expect(kind('slack_schedule_message')).toBe('send')
    expect(kind('slack_complete_file_upload')).toBe('send')
    expect(kind('slack_send_message_draft')).toBe('manage')
    expect(kind('slack_read_thread')).toBe('thread')
    expect(kind('slack_read_channel')).toBe('read')
    expect(kind('slack_search_public')).toBe('read')
    expect(kind('slack_add_reaction')).toBeNull()
  })

  it("extracts a send's place, thread and text, an upload's comment and a schedule's time", () => {
    const reply = { channel_id: CHANNEL, message: 'Done', thread_ts: '1700000000.000100' }
    expect(SLACK_ADAPTER.sendFields(reply, 'slack_send_message')).toEqual({
      recipient: CHANNEL,
      thread: '1700000000.000100',
      body: { field: 'message', text: 'Done' },
    })
    const upload = { channel_id: CHANNEL, file_id: 'F0FILE12345', initial_comment: 'Logs' }
    expect(SLACK_ADAPTER.sendFields(upload, 'mcp__chat__slack_complete_file_upload')).toEqual({
      recipient: CHANNEL,
      thread: null,
      body: { field: 'initial_comment', text: 'Logs' },
    })
    const later = { channel_id: CHANNEL, message: 'Later', post_at: 1_900_000_000 }
    expect(SLACK_ADAPTER.sendFields(later, 'slack_schedule_message')).toMatchObject({ postAt: 1_900_000_000 })
  })

  it('names the place and the people a message mentions, and shows a learned name or the id', () => {
    const input = { channel_id: CHANNEL, message: 'cc <@U0PERSON01> and <@U0PERSON01>' }
    expect(SLACK_ADAPTER.namesIn(input)).toEqual([CHANNEL, 'U0PERSON01'])
    expect(SLACK_ADAPTER.display(CHANNEL, 'deploys')).toBe('#deploys')
    expect(SLACK_ADAPTER.display(CHANNEL, null)).toBe('channel C0PROJ1234, name not known')
    expect(SLACK_ADAPTER.display('U0PERSON01', null)).toBe('Slack user U0PERSON01, name not known')
  })

  it('places a message posted now from its link or a Web API answer, and no schedule or draft', () => {
    const input = { channel_id: CHANNEL, message: 'hi' }
    const place = { container: CHANNEL, thread: '1700000000.000100', message: '1700000000.000100', addressees: [] }
    expect(SLACK_ADAPTER.sentIn('slack_send_message', input, `Message sent: ${LINK}`)).toEqual({
      ...place,
      space: 'acme',
      url: LINK,
    })
    const escaped = JSON.stringify({ message_link: LINK }).replaceAll('/', '\\/')
    expect(SLACK_ADAPTER.sentIn('slack_send_message', input, escaped)).toMatchObject({ space: 'acme', url: LINK })
    const api = JSON.stringify({ ok: true, channel: CHANNEL, ts: '1700000000.000100' })
    expect(SLACK_ADAPTER.sentIn('slack_send_message', input, api)).toEqual({ ...place, url: null })
    expect(SLACK_ADAPTER.sentIn('slack_schedule_message', input, LINK)).toBeNull()
    expect(SLACK_ADAPTER.sentIn('slack_send_message_draft', input, LINK)).toBeNull()
    expect(SLACK_ADAPTER.sentIn('slack_send_message', input, 'Message sent.')).toBeNull()
  })

  it('words a read in the generic form', async () => {
    const plain = await SLACK_ADAPTER.words({ taskId: 't', tool: 'mcp__chat__slack_read_channel', input: {} })
    expect(plain).toMatchObject({ accounted: false })
  })
})

describe('the adapter of a Slack server the user marked', () => {
  const answer = 'Successfully posted message to channel C0XXXXXXXXX (ts=1796235705.689969)'
  const input = { channel_id: '#team-core', text: 'hi', content_type: 'text/plain' }
  const sent = (result: string, args: Record<string, unknown> = input) =>
    SLACK_CLIENT_ADAPTER.sentIn('conversations_add_message', args, result)

  it("is proved by the user's mark alone, and its threads are Slack's", () => {
    expect(SLACK_CLIENT_ADAPTER.proof).toEqual({ kind: 'marked' })
    expect(SLACK_CLIENT_ADAPTER.threadService).toBe('slack')
  })

  it('holds a message and both reactions as sends', () => {
    expect(clientKind('conversations_add_message')).toBe('send')
    expect(clientKind('reactions_add')).toBe('send')
    expect(clientKind('reactions_remove')).toBe('send')
    expect(clientKind('conversations_replies')).toBe('thread')
    expect(clientKind('channels_list')).toBe('read')
    expect(clientKind('usergroups_create')).toBeNull()
  })

  it('extracts a destination as written, and names only one given by id', () => {
    expect(SLACK_CLIENT_ADAPTER.sendFields(input, 'conversations_add_message')).toEqual({
      recipient: '#team-core',
      thread: null,
      body: { field: 'text', text: 'hi' },
    })
    const reaction = { channel_id: CHANNEL, timestamp: '1700000000.000100', emoji: 'eyes' }
    expect(SLACK_CLIENT_ADAPTER.sendFields(reaction, 'reactions_add')).toEqual({
      recipient: CHANNEL,
      thread: '1700000000.000100',
      body: null,
    })
    expect(SLACK_CLIENT_ADAPTER.namesIn(input)).toEqual([])
    expect(SLACK_CLIENT_ADAPTER.namesIn({ channel_id: CHANNEL, text: 'cc <@U0PERSON01>' })).toEqual([
      CHANNEL,
      'U0PERSON01',
    ])
  })

  it('places a message by the channel id and ts its answer names, even for a #name', () => {
    expect(sent(answer)).toEqual({
      container: 'C0XXXXXXXXX',
      thread: '1796235705.689969',
      message: '1796235705.689969',
      url: null,
      addressees: [],
    })
  })

  it('places a reply in the thread it went to', () => {
    const reply =
      'Successfully posted message to channel C0XXXXXXXXX in thread 1796230000.000100 (ts=1796235705.689969)'
    expect(sent(reply, { ...input, thread_ts: '1796230000.000100' })).toMatchObject({
      thread: '1796230000.000100',
      message: '1796235705.689969',
    })
  })

  it('places nothing for a reaction or any other answer', () => {
    expect(SLACK_CLIENT_ADAPTER.sentIn('reactions_add', input, answer)).toBeNull()
    expect(sent(`${answer} and more`)).toBeNull()
    expect(sent(`Note: ${answer}`)).toBeNull()
    expect(sent('Successfully posted message to channel #team-core (ts=1796235705.689969)')).toBeNull()
    expect(sent('Successfully posted message to channel C0XXXXXXXXX (ts=latest)')).toBeNull()
    expect(sent(`Message sent: ${LINK}`)).toBeNull()
  })
})
