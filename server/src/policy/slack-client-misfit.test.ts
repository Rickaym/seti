import { describe, expect, it } from 'vitest'
import { misfitPlain, slackClientMisfit } from './slack-client-misfit.js'

const SEND = 'mcp__slack-user__conversations_add_message'
const REACT = 'mcp__slack-user__reactions_add'
const CORE = 'C0CORE12345'
const PAYLOAD_WORDS = 'This tool has no "payload" argument; its message goes in "text"'

/** A send that names its message `payload`, as older versions of the server did. */
const payloadSend = {
  channel_id: CORE,
  payload: 'Release 91 is live.\nThanks all',
  thread_ts: '1796235705.689969',
  content_type: 'text/plain',
}

describe('slackClientMisfit', () => {
  it('names an argument the send does not define and says the message goes in text', () => {
    expect(slackClientMisfit(SEND, payloadSend)).toEqual({ words: PAYLOAD_WORDS, stray: 'payload' })
  })

  it('names every undefined argument, without pointing at text when the send has it', () => {
    expect(slackClientMisfit(SEND, { channel_id: CORE, text: 'hi', unfurl: true })).toEqual({
      words: 'This tool has no "unfurl" argument',
      stray: null,
    })
    expect(slackClientMisfit(SEND, { channel_id: CORE, text: 'hi', a: 1, b: 2, c: 3 })?.words).toBe(
      'This tool has no "a", "b" or "c" argument',
    )
    expect(slackClientMisfit(REACT, { channel_id: CORE, timestamp: '1.2', name: 'eyes' })).toEqual({
      words: 'This tool has no "name" argument',
      stray: null,
    })
  })

  it('finds nothing in a call of defined arguments, blocks included, or of another tool', () => {
    expect(slackClientMisfit(SEND, { channel_id: CORE, text: 'hi', blocks: '[]' })).toBeNull()
    expect(slackClientMisfit(SEND, { channel_id: CORE, text: 'hi', content_type: 'text/html' })).toBeNull()
    expect(slackClientMisfit('mcp__slack-user__conversations_history', { payload: 'x' })).toBeNull()
  })
})

describe('misfitPlain', () => {
  it('leads the generic form with the caution, quotes the lost message and fills the deny note', () => {
    const plain = misfitPlain(SEND, payloadSend)
    expect(plain).toMatchObject({
      actions: [{ text: 'Conversations add message in Slack-user' }],
      note: `${PAYLOAD_WORDS}. channel_id: "${CORE}", 2 more arguments under Details`,
      warn: true,
      quick: false,
      message: 'Release 91 is live.\nThanks all',
      sends: false,
      edit: null,
      accounted: false,
      denyNote: `${PAYLOAD_WORDS}.`,
    })
  })

  it('keeps the message the send carries in text and says what hides in a lost one', () => {
    expect(misfitPlain(SEND, { channel_id: CORE, text: 'hi', unfurl: true })).toMatchObject({
      message: 'hi',
      denyNote: 'This tool has no "unfurl" argument.',
    })
    expect(misfitPlain(SEND, { channel_id: CORE, payload: 'pay\u200b now' })).toMatchObject({
      message: 'pay now',
      note: `${PAYLOAD_WORDS}. channel_id: "${CORE}". Hidden characters removed here`,
    })
  })

  it('has nothing to add to a call its tool accounts for', () => {
    expect(misfitPlain(SEND, { channel_id: CORE, text: 'hi' })).toBeNull()
  })
})
