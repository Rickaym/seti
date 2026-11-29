import type { WebhookParsed } from '@seti/mod-api'
import { describe, expect, it } from 'vitest'
import { parseMessage } from './message.js'

const direct = {
  sender: '15550100001',
  senderName: 'Ada',
  content: 'Are you free at six?',
  chatJID: '15550100001@s.whatsapp.net',
  isFromMe: false,
  messageId: '3EB0AAAA',
}

const group = {
  ...direct,
  content: 'Lunch is moved to noon',
  chatJID: '120363000000000001@g.us',
  chatName: 'Team lunch',
  isGroup: true,
}

const fieldsOf = (parsed: WebhookParsed) => {
  if (parsed.kind !== 'event') {
    throw new Error(`expected an event, got: ${parsed.reason}`)
  }
  return parsed.fields
}

const reasonOf = (parsed: WebhookParsed) => (parsed.kind === 'ignore' ? parsed.reason : null)

describe('a bridge message as a channel event', () => {
  it('reads a direct message with the sender and its text', () => {
    const fields = fieldsOf(parseMessage(direct))
    expect(fields).toMatchObject({
      source: 'WhatsApp',
      kind: 'message.direct',
      title: 'Message from Ada',
      detail: 'Are you free at six?',
      url: null,
      severity: 'info',
    })
    expect(Number.isNaN(Date.parse(fields.occurred_at))).toBe(false)
  })

  it('names the group a message came from', () => {
    const fields = fieldsOf(parseMessage(group))
    expect(fields.kind).toBe('message.group')
    expect(fields.title).toBe('Message from Ada in Team lunch')
  })

  it('tells a group by its chat id when the bridge leaves out isGroup and its name', () => {
    const older = { ...group, isGroup: undefined, chatName: undefined }
    expect(fieldsOf(parseMessage(older)).title).toBe('Message from Ada in a group')
  })

  it('falls back to the number, then the chat id, when no display name is sent', () => {
    const noName = { ...direct, senderName: undefined }
    expect(fieldsOf(parseMessage(noName)).title).toBe('Message from 15550100001')
    expect(fieldsOf(parseMessage({ ...noName, sender: '' })).title).toBe('Message from 15550100001@s.whatsapp.net')
  })

  it('shows media as a tag before its caption and never carries the bytes', () => {
    const image = { ...direct, content: 'the view', mediaType: 'image', mediaBase64: 'aGVsbG8=' }
    const fields = fieldsOf(parseMessage(image))
    expect(fields.detail).toBe('[image] the view')
    expect(JSON.stringify(fields)).not.toContain('aGVsbG8=')
    expect(fieldsOf(parseMessage({ ...direct, content: '', mediaType: 'audio' })).detail).toBe('[audio]')
    expect(fieldsOf(parseMessage({ ...direct, content: '', mediaType: 'location' })).detail).toBe('[attachment]')
  })

  it('bounds the text and the names', () => {
    const long = { ...group, content: 'x'.repeat(10_000), senderName: 'n'.repeat(500), chatName: 'g'.repeat(500) }
    const fields = fieldsOf(parseMessage(long))
    expect(fields.detail).toHaveLength(2000)
    expect(fields.detail.endsWith('...')).toBe(true)
    expect(fields.title.length).toBeLessThan(200)
  })

  it('leaves out own messages, reactions, broadcasts and empty deliveries, naming no one', () => {
    const reaction = { ...direct, eventType: 'reaction', content: 'x', mediaType: 'reaction' }
    expect(reasonOf(parseMessage({ ...direct, isFromMe: true }))).toBe('own message')
    expect(reasonOf(parseMessage(reaction))).toBe('reaction event')
    expect(reasonOf(parseMessage({ ...direct, mediaType: 'reaction' }))).toBe('reaction event')
    expect(reasonOf(parseMessage({ ...direct, eventType: 'receipt' }))).toBe('receipt event')
    expect(reasonOf(parseMessage({ ...direct, chatJID: 'status@broadcast' }))).toBe('status or broadcast')
    expect(reasonOf(parseMessage({ ...direct, content: '' }))).toBe('no text')
    expect(reasonOf(parseMessage({ ...direct, chatJID: '' }))).toBe('no chat')
    expect(reasonOf(parseMessage(null))).toBe('no chat')
  })
})
