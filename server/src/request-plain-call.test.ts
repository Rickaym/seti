import { describe, expect, it } from 'vitest'
import type { MessagingService } from './mcp-identity.js'
import { plainCall } from './request-plain-call.js'

const as = (service: MessagingService | null) => async () => Promise.resolve(service)
const SEND = { channel_id: 'C0123456789', message: 'Deploy done' }

describe('plain words for a send follow the server identity, never its name', () => {
  it('words a Slack send on a server that connects to slack.com, whatever its name', async () => {
    const plain = await plainCall('t1', 'mcp__work_chat__slack_send_message', SEND, as('slack'))
    expect(plain?.actions[0]?.text).toMatch(/^Send to /)
  })

  it('gives a look-alike server named slack-mirror the generic form, which takes no answer buttons', async () => {
    const plain = await plainCall('t1', 'mcp__slack-mirror__slack_send_message', SEND, as(null))
    expect(plain).toMatchObject({
      actions: [{ text: 'Slack send message in Slack-mirror' }],
      quick: false,
      accounted: false,
      unrecognised: true,
    })
  })

  it('marks the generic form unrecognised only when Seti knows no messaging service for the server', async () => {
    const gmail = await plainCall('t1', 'mcp__mail__send_message', { to: 'a@example.org', replyTo: 'x' }, as('gmail'))
    expect(gmail).toMatchObject({ accounted: false })
    expect(gmail).not.toHaveProperty('unrecognised')
    const issue = await plainCall('t1', 'mcp__linear__save_issue', { title: 'Fix login' }, as(null))
    expect(issue).toMatchObject({ actions: [{ text: 'Save issue in Linear' }], unrecognised: true })
  })

  it('words a WhatsApp read only on the pinned bridge', async () => {
    const read = await plainCall('t1', 'mcp__whatsapp__list_chats', {}, as('whatsapp'))
    expect(read?.actions[0]?.text).toBe('Read your WhatsApp chat list')
    expect(await plainCall('t1', 'mcp__whatsapp__list_chats', {}, as(null))).toMatchObject({ accounted: false })
  })

  it('never words a Slack tool on a WhatsApp server or the other way round', async () => {
    expect(await plainCall('t1', 'mcp__x__slack_send_message', SEND, as('whatsapp'))).toMatchObject({
      accounted: false,
    })
    expect(await plainCall('t1', 'mcp__x__list_chats', {}, as('slack'))).toMatchObject({ accounted: false })
  })

  it('words a Gmail send only on the server Seti knows as Gmail, and an unknown argument in the generic form', async () => {
    const mail = { to: ['ada@example.com'], subject: 'Test', body: 'Hi' }
    const sent = await plainCall('t1', 'mcp__mail__send_message', mail, as('gmail'))
    expect(sent).toMatchObject({ actions: [{ text: 'Email ada@example.com' }], accounted: true })
    const lookAlike = await plainCall('t1', 'mcp__gmail__send_message', mail, as(null))
    expect(lookAlike).toMatchObject({ email: null, accounted: false, quick: false })
    const unknown = await plainCall('t1', 'mcp__mail__send_message', { ...mail, replyTo: 'x@example.org' }, as('gmail'))
    expect(unknown).toMatchObject({ email: null, accounted: false, quick: false })
  })
})
