import { describe, expect, it } from 'vitest'
import type { WhatsappChatFacts } from './plain-whatsapp-chat.js'
import { plainWhatsapp } from './plain-whatsapp.js'

const WA = (tool: string) => `mcp__whatsapp__${tool}`
const DANA = '905550000001@s.whatsapp.net'
const LID = '81234567890123@lid'
const GROUP = '120363000000000001@g.us'
const EMRE = '905550000002@s.whatsapp.net'

const fresh = (name: string, more: Partial<WhatsappChatFacts> = {}): WhatsappChatFacts => ({
  name,
  staleSince: null,
  renamed: null,
  shared: false,
  chatted: true,
  ...more,
})

const look = (facts: Record<string, WhatsappChatFacts>) => new Map(Object.entries(facts))
const KNOWN = look({
  [DANA]: fresh('Dana Kaya'),
  [LID]: fresh('Ops Bot'),
  [GROUP]: fresh('Ops team'),
  [EMRE]: fresh('Emre'),
})

const send = (input: Record<string, unknown>, facts = KNOWN, tool = 'send_message') =>
  plainWhatsapp(WA(tool), input, facts)

describe('a WhatsApp send names its chat by what Seti learned', () => {
  it('names a person with the number muted beside the name, and a group by its name', () => {
    expect(send({ recipient: '905550000001', message: 'On my way' })).toMatchObject({
      actions: [{ text: 'Message Dana Kaya on WhatsApp', detail: '+905550000001' }],
      note: null,
      quick: true,
      sends: true,
      message: 'On my way',
      edit: { field: 'message' },
    })
    expect(send({ recipient: GROUP, message: 'Deploy done' })?.actions).toEqual([
      { text: 'Send to Ops team on WhatsApp', title: null, quoted: false, detail: null },
    ])
  })

  it('a linked id shows the end of the id, since it hides the number', () => {
    expect(send({ recipient: LID, message: 'hi' })?.actions[0]).toMatchObject({
      text: 'Message Ops Bot on WhatsApp',
      detail: 'ID ending 0123',
    })
    expect(send({ recipient: LID, message: 'hi' }, look({}))?.actions[0]).toMatchObject({
      text: 'Message a contact (name not known) on WhatsApp',
      detail: 'ID ending 0123',
    })
  })

  it('a reply names who it answers, in a group by the quoted author', () => {
    const quoted = { quoted_message_id: 'AB12', quoted_content: 'when?' }
    expect(send({ recipient: DANA, message: 'now', ...quoted })?.actions[0]?.text).toBe(
      'Reply to Dana Kaya on WhatsApp',
    )
    expect(send({ recipient: GROUP, message: 'now', ...quoted, quoted_sender_jid: EMRE })?.actions[0]?.text).toBe(
      'Reply to Emre in Ops team',
    )
    const stranger = { ...quoted, quoted_sender_jid: '905559999999@s.whatsapp.net' }
    expect(send({ recipient: GROUP, message: 'now', ...stranger })?.actions[0]?.text).toBe(
      'Reply in Ops team on WhatsApp',
    )
  })

  it('a reaction says whose message it answers and takes Yes and No', () => {
    const react = (input: Record<string, unknown>) =>
      send({ message_id: 'AB12', emoji: '\u{1F44D}', ...input }, KNOWN, 'send_reaction')
    expect(react({ recipient: DANA })).toMatchObject({
      actions: [{ text: "React \u{1F44D} to Dana Kaya's message" }],
      quick: true,
      sends: false,
    })
    expect(react({ recipient: GROUP, sender_jid: EMRE })?.actions[0]?.text).toBe(
      "React \u{1F44D} to Emre's message in Ops team",
    )
    expect(react({ recipient: GROUP, from_me: true })?.actions[0]?.text).toBe(
      'React \u{1F44D} to your message in Ops team',
    )
    expect(react({ recipient: '905558888888' })).toMatchObject({
      actions: [{ text: 'React \u{1F44D} in your chat with +905558888888' }],
      quick: false,
    })
  })

  it('a read names the chat it reads', () => {
    expect(plainWhatsapp(WA('list_messages'), { chat_jid: GROUP }, KNOWN)?.note).toBe('In your chat with Ops team')
  })
})

describe('when a WhatsApp send takes Send and No on its notification', () => {
  const quick = (input: Record<string, unknown>, facts = KNOWN, tool = 'send_message') =>
    send(input, facts, tool)?.quick

  it('a known, fresh chat with the whole message shown is quick', () => {
    expect(quick({ recipient: DANA, message: 'ok' })).toBe(true)
    expect(quick({ recipient: GROUP, message: 'ok', quoted_message_id: 'A', quoted_sender_jid: EMRE })).toBe(true)
  })

  it.each([
    ['an unknown number', { recipient: '905557777777', message: 'ok' }, KNOWN, 'send_message'],
    ['a file', { recipient: DANA, media_path: '/out/a.pdf', caption: 'ok' }, KNOWN, 'send_file'],
    ['a voice note', { recipient: DANA, media_path: '/out/a.ogg' }, KNOWN, 'send_audio_message'],
    ['a mention', { recipient: GROUP, message: 'ok', mentions: [EMRE] }, KNOWN],
    ['hidden characters', { recipient: DANA, message: 'ok\u202E' }, KNOWN],
    ['a stale name', { recipient: DANA, message: 'ok' }, look({ [DANA]: fresh('Dana', { staleSince: '2026-10-01' }) })],
  ])('%s stays Open-only', (_case, input, facts, tool = 'send_message') => {
    expect(quick(input, facts, tool)).toBe(false)
  })

  it('a group mention of everyone says so and stays Open-only', () => {
    expect(send({ recipient: GROUP, message: '@all deploy at 5' })).toMatchObject({
      note: 'Mentions everyone in Ops team',
      warn: true,
      quick: false,
    })
  })

  it('a first message to a number or group says so and stays Open-only', () => {
    const never = look({
      [DANA]: fresh('Dana Kaya', { chatted: false }),
      [GROUP]: fresh('Ops team', { chatted: false }),
    })
    expect(send({ recipient: DANA, message: 'hi' }, never)).toMatchObject({
      note: 'First message to this number',
      quick: false,
    })
    expect(send({ recipient: GROUP, message: 'hi' }, never)?.note).toBe('First message to this group')
  })

  it('a recent rename or a name another chat shares shows both, warns and stays Open-only', () => {
    const renamed = look({ [DANA]: fresh('Dana Kaya', { renamed: { from: 'Dana K', on: '2026-12-01' } }) })
    expect(send({ recipient: DANA, message: 'hi' }, renamed)).toMatchObject({
      actions: [{ text: 'Message Dana Kaya on WhatsApp', detail: '+905550000001' }],
      note: 'Named "Dana K" until 2026-12-01',
      warn: true,
      quick: false,
    })
    const shared = look({ [GROUP]: fresh('Ops team', { shared: true }) })
    expect(send({ recipient: GROUP, message: 'hi' }, shared)).toMatchObject({
      actions: [{ text: 'Send to Ops team on WhatsApp', detail: 'Group ID ending 0001' }],
      note: 'Another chat goes by a name like "Ops team"',
      warn: true,
      quick: false,
    })
  })
})
