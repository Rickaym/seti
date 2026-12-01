import { describe, expect, it } from 'vitest'
import { plainWhatsapp } from './plain-whatsapp.js'

const WA = (tool: string) => `mcp__whatsapp__${tool}`
const headline = (tool: string, input: Record<string, unknown>) =>
  plainWhatsapp(WA(tool), input)?.actions[0]?.text ?? null

describe('plainWhatsapp reads', () => {
  it('names a read of the chat list as light, with Yes and No', () => {
    expect(plainWhatsapp(WA('list_chats'), { limit: 20 })).toMatchObject({
      actions: [{ text: 'Read your WhatsApp chat list' }],
      note: null,
      quick: true,
      sends: false,
    })
  })

  it('states the search a read narrows to, on one clean line', () => {
    expect(plainWhatsapp(WA('list_chats'), { query: 'Ops\nteam\u202E' })?.note).toBe('Matching "Ops team"')
    expect(plainWhatsapp(WA('list_messages'), { chat_jid: '905551112233@s.whatsapp.net' })?.note).toBe(
      'In your chat with +905551112233',
    )
  })
})

describe('plainWhatsapp sends', () => {
  it('names a message, a reply, a file and a reaction', () => {
    expect(headline('send_message', { recipient: '905551112233', message: 'hi' })).toBe(
      'Message +905551112233 on WhatsApp',
    )
    expect(headline('send_message', { recipient: '905551112233', message: 'hi', quoted_message_id: 'AB12' })).toBe(
      'Reply to +905551112233 on WhatsApp',
    )
    expect(headline('send_file', { recipient: '905551112233', media_path: '/work/agent/out/q3 report.pdf' })).toBe(
      'Send "q3 report.pdf" to +905551112233 on WhatsApp',
    )
    expect(headline('send_reaction', { recipient: '905551112233', message_id: 'AB12', emoji: '\u{1F44D}' })).toBe(
      'React \u{1F44D} in your chat with +905551112233',
    )
  })

  it('a message to a number Seti has no name for sends, with its text and line breaks, and asks for Open', () => {
    const plain = plainWhatsapp(WA('send_message'), { recipient: '905551112233@s.whatsapp.net', message: 'a\nb' })
    expect(plain).toMatchObject({ quick: false, sends: true, message: 'a\nb' })
  })

  it('a group Seti cannot name, a file, a voice note or mentions ask for Open', () => {
    const group = plainWhatsapp(WA('send_message'), { recipient: '120363000000000000@g.us', message: 'x' })
    expect(group).toMatchObject({ actions: [{ text: 'Message a group (name not known) on WhatsApp' }], quick: false })
    expect(plainWhatsapp(WA('send_file'), { recipient: '905551112233', media_path: '/x/a.png' })?.quick).toBe(false)
    expect(plainWhatsapp(WA('send_audio_message'), { recipient: '905551112233', media_path: '/x/a.ogg' })?.quick).toBe(
      false,
    )
    const mention = plainWhatsapp(WA('send_message'), { recipient: '905551112233', message: 'x', mentions: ['9055'] })
    expect(mention).toMatchObject({ note: 'Mentions 1 person', quick: false })
  })

  it.each([
    ['an unknown argument', { recipient: '905551112233', message: 'x', forward_to: '905550000000' }],
    ['a phone with a plus', { recipient: '+905551112233', message: 'x' }],
    ['a name instead of a number', { recipient: 'Dana', message: 'x' }],
    ['a number with a hidden character', { recipient: '90555\u200B1112233', message: 'x' }],
    ['a broadcast list', { recipient: '905551112233@broadcast', message: 'x' }],
    ['no message', { recipient: '905551112233' }],
    ['a message that is not text', { recipient: '905551112233', message: 5 }],
    ['mentions that are not a list', { recipient: '905551112233', message: 'x', mentions: '905551112233' }],
    ['a long text as an emoji', { recipient: '905551112233', message_id: 'A', emoji: 'thumbs up please' }],
  ])('shows %s as written', (_case, input) => {
    const tool = 'emoji' in input ? 'send_reaction' : 'send_message'
    expect(plainWhatsapp(WA(tool), input)).toBeNull()
  })

  it('hidden characters in the message are removed and said', () => {
    const plain = plainWhatsapp(WA('send_message'), { recipient: '905551112233', message: 'ok\u2066 go' })
    expect(plain).toMatchObject({ message: 'ok go', note: 'Hidden characters removed here', warn: true, quick: false })
  })

  it('leaves other servers and unknown WhatsApp tools alone', () => {
    expect(plainWhatsapp('mcp__chat__send_message', { recipient: '905551112233', message: 'x' })).toBeNull()
    expect(plainWhatsapp(WA('delete_chat'), { recipient: '905551112233' })).toBeNull()
  })
})
