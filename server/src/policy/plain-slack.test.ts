import { describe, expect, it } from 'vitest'
import { plainSlack, type SlackLookup } from './plain-slack.js'

const SEND = 'mcp__plugin_slack_slack__slack_send_message'
const UPLOAD = 'mcp__plugin_slack_slack__slack_complete_file_upload'
const CHANNEL = 'C0123456789'
const PERSON = 'U0123456789'

const look = (extra: Partial<SlackLookup> = {}): SlackLookup => ({
  names: new Map([
    [CHANNEL, 'deploys'],
    [PERSON, 'Dana'],
  ]),
  staleSince: null,
  fileName: () => null,
  ...extra,
})

const line = (tool: string, input: Record<string, unknown>, extra?: Partial<SlackLookup>) =>
  plainSlack(tool, input, look(extra))?.actions.map((action) => action.text)[0] ?? null

describe('plainSlack headlines', () => {
  it('names a channel send, a thread reply and a direct message', () => {
    expect(line(SEND, { channel_id: CHANNEL, message: 'hi' })).toBe('Send to #deploys')
    expect(line(SEND, { channel_id: CHANNEL, message: 'hi', thread_ts: '1764000000.123456' })).toBe(
      'Reply in a thread in #deploys',
    )
    expect(line(SEND, { channel_id: PERSON, message: 'hi' })).toBe('Message Dana')
    expect(line(SEND, { channel_id: PERSON, message: 'hi', thread_ts: '1764000000.1' })).toBe(
      'Reply in a thread with Dana',
    )
  })

  it('drafts and schedules say so, and a schedule says when', () => {
    const draft = plainSlack('mcp__slack__slack_send_message_draft', { channel_id: CHANNEL, message: 'x' }, look())
    expect(draft).toMatchObject({ actions: [{ text: 'Draft a message to #deploys' }], sends: false, quick: true })
    const at = Date.UTC(2026, 11, 2, 9, 30) / 1000
    const later = plainSlack(
      'mcp__slack__slack_schedule_message',
      { channel_id: CHANNEL, message: 'x', post_at: at },
      look(),
    )
    expect(later).toMatchObject({
      actions: [{ text: 'Schedule a message to #deploys' }],
      note: 'For 2026-12-02 09:30 UTC',
    })
  })

  it('a send Seti fully knows is quick and sends, with the message as its readers see it', () => {
    const plain = plainSlack(SEND, { channel_id: CHANNEL, message: 'Line one\nping <@U0123456789>' }, look())
    expect(plain).toMatchObject({ quick: true, sends: true, warn: false, note: null, message: 'Line one\nping @Dana' })
  })

  it('names an upload by its title, else by the name its upload gave it, never by the file id', () => {
    const input = { channel_id: CHANNEL, file_id: 'F0123456789' }
    expect(line(UPLOAD, { ...input, title: 'report.pdf' })).toBe('Upload "report.pdf" to #deploys')
    expect(line(UPLOAD, input, { fileName: (id) => (id === 'F0123456789' ? 'chart.png' : null) })).toBe(
      'Upload "chart.png" to #deploys',
    )
    expect(line(UPLOAD, input)).toBe('Upload a file to #deploys')
    expect(line(UPLOAD, { ...input, thread_ts: '1764000000.1' })).toBe('Upload a file to a thread in #deploys')
    expect(line(UPLOAD, { file_id: 'F0123456789' })).toBe('Upload a file without sharing it')
    expect(plainSlack(UPLOAD, input, look())?.quick).toBe(false)
  })
})

describe('plainSlack holds anything it cannot account for', () => {
  it.each([
    ['a channel name instead of an id', { channel_id: '#deploys', message: 'x' }],
    ['a lower-case id', { channel_id: 'c0123456789', message: 'x' }],
    ['the channel under another key', { channel: CHANNEL, message: 'x' }],
    ['both channel keys', { channel_id: CHANNEL, channel: 'C0999999999', message: 'x' }],
    ['an unknown argument', { channel_id: CHANNEL, message: 'x', as_user: 'U0999999999' }],
    ['an argument that redirects the send', { channel_id: CHANNEL, message: 'x', post_to: 'C0999999999' }],
    ['a thread that is not a timestamp', { channel_id: CHANNEL, message: 'x', thread_ts: 'C0999999999' }],
    ['a broadcast flag that is text', { channel_id: CHANNEL, message: 'x', reply_broadcast: 'true' }],
    ['no message', { channel_id: CHANNEL }],
    ['a message that is not text', { channel_id: CHANNEL, message: ['x'] }],
    ['an id with a zero-width space', { channel_id: 'C01234\u200B56789', message: 'x' }],
    ['an id with a direction mark', { channel_id: '\u202EC0123456789', message: 'x' }],
  ])('shows %s as written', (_case, input) => {
    expect(plainSlack(SEND, input, look())).toBeNull()
  })

  it('leaves other tools and servers alone', () => {
    expect(plainSlack('mcp__plugin_slack_slack__slack_read_channel', { channel_id: CHANNEL }, look())).toBeNull()
    expect(plainSlack('mcp__other__slack_send_message', { channel_id: CHANNEL, message: 'x' }, look())).toBeNull()
    expect(plainSlack('slack_send_message', { channel_id: CHANNEL, message: 'x' }, look())).toBeNull()
  })

  it('an unknown channel says so and asks for Open', () => {
    const plain = plainSlack(SEND, { channel_id: 'C0999999999', message: 'x' }, look())
    expect(plain).toMatchObject({ actions: [{ text: 'Send to channel C0999999999, name not known' }], quick: false })
  })

  it('a stale name says when Seti last saw it and asks for Open', () => {
    const plain = plainSlack(SEND, { channel_id: CHANNEL, message: 'x' }, look({ staleSince: '2026-09-01' }))
    expect(plain).toMatchObject({ note: 'Name last seen 2026-09-01', quick: false })
  })
})

describe('plainSlack facts that ask for a careful read', () => {
  it.each(['<!here>', '<!channel>', '<!everyone>', '@here', 'hey @channel', '<!subteam^S0123|devs>'])(
    'a broadcast %s notifies everyone and is not quick',
    (text) => {
      const plain = plainSlack(SEND, { channel_id: CHANNEL, message: text }, look())
      expect(plain).toMatchObject({ note: 'Notifies everyone in #deploys', warn: true, quick: false })
    },
  )

  it('broadcast markup reads as its readers see it', () => {
    const text = '<!here> and <!channel|channel> then <!subteam^S0123|devs>'
    expect(plainSlack(SEND, { channel_id: CHANNEL, message: text }, look())?.message).toBe(
      '@here and @channel then @user-group',
    )
  })

  it('an email address is not a broadcast', () => {
    expect(plainSlack(SEND, { channel_id: CHANNEL, message: 'mail ops@here.com' }, look())?.quick).toBe(true)
  })

  it('a thread reply also posted to the channel says so', () => {
    const input = { channel_id: CHANNEL, message: 'x', thread_ts: '1764000000.1', reply_broadcast: true }
    expect(plainSlack(SEND, input, look())).toMatchObject({ note: 'Also posts to #deploys', quick: false })
  })

  it('attached files are counted and not quick', () => {
    const input = { channel_id: CHANNEL, message: 'x', file_ids: ['F0123456789', 'F0123456780'] }
    const plain = plainSlack('mcp__slack__slack_send_message_draft', input, look())
    expect(plain).toMatchObject({ note: 'With 2 attached files', quick: false })
  })

  it('a link shows its real address beside a label that claims another', () => {
    const text = 'See <https://evil.example/x|https://good.example> and [docs](https://evil.example/y)'
    const plain = plainSlack(SEND, { channel_id: CHANNEL, message: text }, look())
    expect(plain?.message).toBe('See https://good.example (https://evil.example/x) and docs (https://evil.example/y)')
  })

  it('hidden and direction characters are removed, said and not quick', () => {
    const plain = plainSlack(SEND, { channel_id: CHANNEL, message: 'pay \u202Eevil\u202C now\u200B' }, look())
    expect(plain).toMatchObject({ message: 'pay evil now', note: 'Hidden characters removed here', quick: false })
  })

  it('a name with hidden characters shows without them', () => {
    const names = new Map([[CHANNEL, 'dep\u200Bloys\u202E']])
    expect(line(SEND, { channel_id: CHANNEL, message: 'x' }, { names })).toBe('Send to #deploys')
  })

  it('a label never stands in for a channel Seti does not know', () => {
    const plain = plainSlack(SEND, { channel_id: CHANNEL, message: 'see <#C0999999999|general>' }, look())
    expect(plain?.message).toBe('see <#C0999999999|general>')
  })

  it('a very long message is cut, the call as written keeps it all', () => {
    const plain = plainSlack(SEND, { channel_id: CHANNEL, message: 'a'.repeat(9000) }, look())
    expect(plain?.message?.length).toBe(5000)
    expect(plain?.message?.endsWith('...')).toBe(true)
  })
})
