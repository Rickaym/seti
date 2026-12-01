import { describe, expect, it } from 'vitest'
import { now } from './db.js'
import { messageWords } from './message-plain.js'
import { messageSend } from './policy/plain-message.js'
import { slackNames } from './store/slack-names.js'

const SEND = 'mcp__plugin_slack_slack__slack_send_message'
const SCHEDULE = 'mcp__plugin_slack_slack__slack_schedule_message'
const DRAFT = 'mcp__plugin_slack_slack__slack_send_message_draft'
const WHATSAPP = 'mcp__whatsapp__send_message'
const CHANNEL = 'C0PLAIN0001'
const PERSON = 'U0PLAIN0001'
const UNNAMED = 'C0PLAIN0009'

await slackNames.learn(
  [
    { id: CHANNEL, kind: 'channel', name: 'int-acme' },
    { id: PERSON, kind: 'user', name: 'Dana' },
    { id: 'C0PLAIN0002', kind: 'channel', name: '\u202etsop\u200b' },
  ],
  'test',
  now(),
)

const words = async (tool: string, input: Record<string, unknown>) => messageWords(tool, input)

describe('a message send in plain words', () => {
  it('names a channel send, shows the text as sent and answers Send on a notification', async () => {
    const text = 'Update: GPU testing done.\nSee [the report](https://x.example/r) and <https://y.example|docs>.'
    expect(await words(SEND, { channel_id: CHANNEL, message: text })).toEqual({
      actions: [{ text: 'Send to #int-acme', title: null, quoted: false }],
      note: null,
      warn: false,
      quick: true,
      message: 'Update: GPU testing done.\nSee the report (https://x.example/r) and docs (https://y.example).',
    })
  })

  it('says a thread reply, a DM, a draft and a scheduled message with their facts', async () => {
    const thread = await words(SEND, { channel_id: CHANNEL, message: 'ok', thread_ts: '1764600000.123456' })
    expect(thread?.actions[0]?.text).toBe('Reply in a thread in #int-acme')
    expect((await words(SEND, { channel_id: PERSON, message: 'hi' }))?.actions[0]?.text).toBe('Message Dana')
    const draft = await words(DRAFT, { channel_id: CHANNEL, message: 'hi' })
    expect(draft).toMatchObject({
      actions: [{ text: 'Draft a message in #int-acme' }],
      note: 'Saved as a draft, not sent',
    })
    const later = await words(SCHEDULE, { channel_id: CHANNEL, message: 'hi', post_at: 1796169600 })
    expect(later).toMatchObject({ note: 'Posts at 2026-12-02T00:00 UTC', quick: true })
  })

  it('keeps Open only for a wide mention, files, a broadcast or a name Seti does not know', async () => {
    const here = await words(SEND, { channel_id: CHANNEL, message: 'Heads up <!here>' })
    expect(here).toMatchObject({ note: 'Mentions @here', warn: true, quick: false })
    const files = await words(SCHEDULE, {
      channel_id: CHANNEL,
      message: 'x',
      post_at: 1796169600,
      file_ids: ['F0ABCDEF12'],
    })
    expect(files).toMatchObject({ quick: false })
    expect(files?.note).toContain('Files attached: F0ABCDEF12')
    const broadcast = await words(SEND, {
      channel_id: CHANNEL,
      message: 'x',
      thread_ts: '1764600000.1',
      reply_broadcast: true,
    })
    expect(broadcast).toMatchObject({
      actions: [{ text: 'Reply in a thread in #int-acme, also posted to the channel' }],
      quick: false,
    })
    const unknown = await words(SEND, { channel_id: UNNAMED, message: 'x' })
    expect(unknown).toMatchObject({ actions: [{ text: `Send to channel ${UNNAMED}, name not known` }], quick: false })
  })

  it('strips hidden characters from a name and shows them in the text', async () => {
    const sent = await words(SEND, { channel_id: 'C0PLAIN0002', message: 'pay \u202eevil\u200b now' })
    expect(sent?.actions[0]?.text).toBe('Send to #tsop')
    expect(sent?.message).toBe('pay <U+202E>evil<U+200B> now')
  })

  it('names a WhatsApp send by its number, never quick since Seti knows no names there', async () => {
    expect(await words(WHATSAPP, { recipient: '420601234567', message: 'hi', mentions: null })).toMatchObject({
      actions: [{ text: 'Message 420601234567 on WhatsApp' }],
      quick: false,
      message: 'hi',
    })
  })
})

describe('message sends that show as written', () => {
  it.each<[string, Record<string, unknown>]>([
    [SEND, { channel_id: CHANNEL, message: 'x', channel: 'C0OTHER0001' }],
    [SEND, { channel_id: CHANNEL, message: 'x', as_user: true }],
    [SEND, { channel_id: CHANNEL, message: 'x', blocks: [{ type: 'section' }] }],
    [SEND, { channel_id: CHANNEL, message: 'x', attachments: [] }],
    [SEND, { channel_id: CHANNEL, message: 'x', reply_broadcast: 'yes' }],
    [SEND, { channel_id: CHANNEL, message: 'x', thread_ts: 'C0OTHER0001' }],
    [SEND, { channel_id: CHANNEL, message: 'x', file_ids: ['F0ABCDEF12'] }],
    [SEND, { channel_id: '#int-acme', message: 'x' }],
    [SEND, { channel_id: 'C0PLAIN0001\u200b', message: 'x' }],
    [SEND, { channel_id: CHANNEL, message: '   ' }],
    [SEND, { channel_id: CHANNEL, message: 5 }],
    [SCHEDULE, { channel_id: CHANNEL, message: 'x' }],
    [SCHEDULE, { channel_id: CHANNEL, message: 'x', post_at: '1796169600' }],
    [DRAFT, { channel_id: CHANNEL, message: 'x', reply_broadcast: true }],
    [WHATSAPP, { recipient: '+420 601 234 567', message: 'x' }],
    [WHATSAPP, { recipient: '420601234567', message: 'x', media_path: '/home/me/.ssh/id_rsa' }],
    [WHATSAPP, { recipient: '420601234567', message: 'x', mentions: ['everyone'] }],
    ['mcp__whatsapp__send_file', { recipient: '420601234567', media_path: '/work/agent/x.png' }],
    ['mcp__other__send_message', { channel_id: CHANNEL, message: 'x' }],
  ])('%s %j', (tool, input) => {
    expect(messageSend(tool, input)).toBeNull()
  })

  it('shows a very long message whole up to its cap', async () => {
    const sent = await words(SEND, { channel_id: CHANNEL, message: 'a'.repeat(7000) })
    expect(sent?.message).toHaveLength(6000)
  })
})
