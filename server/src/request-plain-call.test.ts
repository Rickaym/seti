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

  it('leaves a look-alike server named slack-mirror as written, so it gets no answer buttons', async () => {
    expect(await plainCall('t1', 'mcp__slack-mirror__slack_send_message', SEND, as(null))).toBeNull()
  })

  it('words a WhatsApp read only on the pinned bridge', async () => {
    const read = await plainCall('t1', 'mcp__whatsapp__list_chats', {}, as('whatsapp'))
    expect(read?.actions[0]?.text).toBe('Read your WhatsApp chat list')
    expect(await plainCall('t1', 'mcp__whatsapp__list_chats', {}, as(null))).toBeNull()
  })

  it('never words a Slack tool on a WhatsApp server or the other way round', async () => {
    expect(await plainCall('t1', 'mcp__x__slack_send_message', SEND, as('whatsapp'))).toBeNull()
    expect(await plainCall('t1', 'mcp__x__list_chats', {}, as('slack'))).toBeNull()
  })
})
