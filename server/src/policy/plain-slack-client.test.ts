import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  plainSlackClient,
  SLACK_CLIENT_TOOLS,
  slackClientSummary,
  type SlackClientLookup,
} from './plain-slack-client.js'

const SCHEMAS = JSON.parse(fs.readFileSync(new URL('slack-client-schemas.json', import.meta.url), 'utf8')) as {
  tools: Record<string, { required: string[]; properties: Record<string, string> }>
}

const SEND = 'mcp__slack-user__conversations_add_message'
const REACT = 'mcp__slack-user__reactions_add'
const UNREACT = 'mcp__slack-user__reactions_remove'
const CORE = 'C0CORE12345'

const look = (over: Partial<SlackClientLookup> = {}): SlackClientLookup => ({
  names: new Map([[CORE, 'team-core']]),
  resolved: CORE,
  staleSince: null,
  ...over,
})

const send = (input: Record<string, unknown>, lookup = look()) => plainSlackClient(SEND, input, lookup)

describe('the slack-mcp-server table', () => {
  it('names every argument of the real schemas, accounting for all but blocks, which replaces the text', () => {
    for (const [name, spec] of Object.entries(SLACK_CLIENT_TOOLS)) {
      const schema = SCHEMAS.tools[name]
      expect(schema, name).toBeDefined()
      const real = Object.keys(schema?.properties ?? {})
      const sorted = (keys: string[]) => keys.toSorted((a, b) => a.localeCompare(b, 'en'))
      expect(sorted([...Object.keys(spec.keys), ...spec.unworded]), name).toEqual(sorted(real))
      expect(
        spec.unworded.filter((key) => key !== 'blocks'),
        name,
      ).toEqual([])
    }
  })

  it('leaves the reads to the generic form', () => {
    expect(plainSlackClient('mcp__slack-user__conversations_history', { channel_id: '#team-core' }, look())).toBeNull()
  })
})

describe('plainSlackClient sends', () => {
  it('words a send to a #name it resolves, with the id in a tooltip, and lets it be edited', () => {
    const plain = send({ channel_id: '#team-core', text: 'Deploy done', content_type: 'text/plain' })
    expect(plain?.actions).toEqual([
      { text: 'Send to #team-core', title: null, quoted: false, hint: `Channel ${CORE}` },
    ])
    expect(plain).toMatchObject({
      message: 'Deploy done',
      sends: true,
      quick: true,
      note: null,
      format: 'Plain text',
      accounted: true,
    })
    expect(plain?.edit).toMatchObject({ field: 'text', broadcasts: true, subject: null, html: null })
  })

  it('says Seti does not know a #name it cannot resolve, and keeps it off the notification', () => {
    const plain = send({ channel_id: '#elsewhere', text: 'hi', content_type: 'text/plain' }, look({ resolved: null }))
    expect(plain?.actions[0]?.text).toBe('Send to #elsewhere')
    expect(plain?.actions[0]?.hint).toBeUndefined()
    expect(plain).toMatchObject({ note: 'Seti does not know this channel', format: 'Plain text', quick: false })
  })

  it('shows the name as given even when Seti knows its id by another name', () => {
    const plain = send({ channel_id: '#core', text: 'hi', content_type: 'text/plain' })
    expect(plain?.actions[0]).toMatchObject({ text: 'Send to #core', hint: `Channel ${CORE}` })
  })

  it('words an id by the name Seti learned, and a person or a thread as such', () => {
    expect(send({ channel_id: CORE, text: 'hi' })?.actions[0]?.text).toBe('Send to #team-core')
    expect(send({ channel_id: '@dana', text: 'hi' }, look({ resolved: 'U0DANA12345' }))?.actions[0]).toMatchObject({
      text: 'Message @dana',
      hint: 'Slack user U0DANA12345',
    })
    const reply = send({ channel_id: CORE, text: 'hi', thread_ts: '1796235705.689969' })
    expect(reply?.actions[0]?.text).toBe('Reply in a thread in #team-core')
  })

  it('shows Markdown as its source text with its format apart from the facts, the default included', () => {
    const plain = send({ channel_id: CORE, text: '# Done\n*shipped*', content_type: 'text/markdown' })
    expect(plain).toMatchObject({ message: '# Done\n*shipped*', note: null, format: 'Markdown', quick: true })
    expect(send({ channel_id: CORE, text: 'hi' })?.format).toBe('Markdown')
  })

  it('shows Markdown as Slack posts it: lines one break apart run together, and says how many', () => {
    const text = 'Status\n\n\u2022 *first*\n\u2022 second\n- a list item\n- another'
    const plain = send({ channel_id: CORE, text, content_type: 'text/markdown' })
    expect(plain).toMatchObject({
      message: 'Status\n\n\u2022 *first*\u2022 second\n- a list item\n- another',
      format: 'Markdown: Slack joins 1 line break',
    })
    expect(plain?.breaks).toMatchObject({ args: { content_type: 'text/plain' }, message: text, format: 'Plain text' })
    expect(plain?.breaks?.hint).toContain('text/plain')
  })

  it('offers no way to keep line breaks that Slack keeps already', () => {
    expect(send({ channel_id: CORE, text: 'one\n\ntwo', content_type: 'text/markdown' })?.breaks).toBeUndefined()
    expect(send({ channel_id: CORE, text: 'one\ntwo', content_type: 'text/plain' })).toMatchObject({
      message: 'one\ntwo',
      format: 'Plain text',
    })
    expect(send({ channel_id: CORE, text: 'one\ntwo', content_type: 'text/plain' })?.breaks).toBeUndefined()
  })

  it('keeps the careful facts in the note, and the format apart, so the plain text form swaps only it', () => {
    const plain = send({ channel_id: CORE, text: 'Heads up @here\nnow' })
    expect(plain?.note).toBe('Notifies everyone in #team-core')
    expect(plain?.format).toBe('Markdown: Slack joins 1 line break')
    expect(plain?.breaks?.format).toBe('Plain text')
  })

  it('asks for a careful read of a broadcast, hidden characters or a stale name', () => {
    const loud = send({ channel_id: CORE, text: 'Heads up @here', content_type: 'text/plain' })
    expect(loud).toMatchObject({ warn: true, quick: false, note: 'Notifies everyone in #team-core' })
    const hidden = send({ channel_id: CORE, text: 'pay\u200b now', content_type: 'text/plain' })
    expect(hidden).toMatchObject({ message: 'pay now', warn: true, quick: false })
    const stale = send({ channel_id: CORE, text: 'hi', content_type: 'text/plain' }, look({ staleSince: '2026-09-01' }))
    expect(stale).toMatchObject({ quick: false, note: 'Name last seen 2026-09-01' })
  })

  it('leaves a call it cannot account for to the generic form', () => {
    expect(send({ channel_id: CORE, text: 'hi', blocks: '[]' })).toBeNull()
    expect(send({ channel_id: CORE, text: 'hi', unfurl: true })).toBeNull()
    expect(send({ channel_id: CORE, text: 'hi', content_type: 'text/html' })).toBeNull()
    expect(send({ channel_id: '#team\u200bcore', text: 'hi' })).toBeNull()
    expect(send({ channel_id: '#team core', text: 'hi' })).toBeNull()
    expect(send({ channel_id: CORE, text: '  ' })).toBeNull()
    expect(send({ channel_id: CORE, text: 'hi', thread_ts: 'latest' })).toBeNull()
  })
})

describe('plainSlackClient reactions', () => {
  const reaction = { channel_id: '#team-core', timestamp: '1796235705.689969', emoji: 'white_check_mark' }

  it('words a reaction as a light Yes or No without an editor', () => {
    expect(plainSlackClient(REACT, reaction, look())).toMatchObject({
      actions: [{ text: 'React :white_check_mark: to a message in #team-core' }],
      sends: false,
      quick: true,
      edit: null,
      message: null,
    })
    expect(plainSlackClient(UNREACT, reaction, look())?.actions[0]?.text).toBe(
      'Remove your :white_check_mark: reaction from a message in #team-core',
    )
  })

  it('keeps a reaction in an unknown channel or with an odd emoji off the quick path', () => {
    expect(plainSlackClient(REACT, reaction, look({ resolved: null }))).toMatchObject({ quick: false })
    expect(plainSlackClient(REACT, { ...reaction, emoji: ':tada:' }, look())).toBeNull()
    expect(plainSlackClient(REACT, { ...reaction, emoji: 'tada\u200b' }, look())).toBeNull()
  })
})

describe('slackClientSummary', () => {
  it('names the destination as the call gives it', () => {
    expect(slackClientSummary(SEND, { channel_id: '#team-core', text: 'hi' })).toBe('Send to #team-core: hi')
    expect(slackClientSummary('mcp__slack-user__channels_list', {})).toBeNull()
  })
})
