import type { PermissionRequest } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { editableMessage, keptPlain, messageState, sendsOnKey } from '@/lib/message-edit'

const EDIT = { field: 'message', max: 20, broadcasts: true, subject: null, html: null, simplifies: false }

const request = (patch: Partial<PermissionRequest> = {}): PermissionRequest =>
  ({
    editable: true,
    input: JSON.stringify({ channel_id: 'C0123456789', message: 'Hi <@U0123456789>' }),
    plain: {
      actions: [{ text: 'Send to #general', title: null, quoted: false }],
      note: null,
      warn: false,
      quick: true,
      message: 'Hi @Dana',
      sends: true,
      edit: EDIT,
      email: null,
      others: 0,
      steps: null,
      accounted: true,
    },
    ...patch,
  }) as PermissionRequest

describe('a message edited in place', () => {
  it('starts from the text the call sends, not the words the quote shows', () => {
    expect(editableMessage(request())).toEqual({
      edit: EDIT,
      original: 'Hi <@U0123456789>',
      subject: null,
      breaks: null,
    })
  })

  it('is offered only where the server lets the call be edited and words its message', () => {
    expect(editableMessage(request({ editable: false }))).toBeNull()
    expect(editableMessage(request({ plain: null }))).toBeNull()
    expect(editableMessage(null)).toBeNull()
  })

  it('stops an empty or too long message, and marks a broadcast the edit adds', () => {
    const message = { edit: EDIT, original: 'Hi', subject: null }
    expect(messageState(message, 'Hi')).toEqual({
      edited: false,
      body: false,
      problem: null,
      careful: null,
      simplified: null,
    })
    expect(messageState(message, ' ').problem).toBe('A message cannot be empty')
    expect(messageState(message, 'x'.repeat(25)).problem).toBe('5 characters over the limit of 20')
    expect(messageState(message, 'Hi @here').careful).toBe('Your edit notifies everyone in the channel')
    expect(messageState({ edit: EDIT, original: 'Hi @here', subject: null }, 'Hey @here').careful).toBeNull()
    expect(
      messageState({ edit: { ...EDIT, broadcasts: false }, original: 'Hi', subject: null }, 'Hi @here').careful,
    ).toBeNull()
  })

  it("counts an email's subject as an edit and says when the text loses its formatting", () => {
    const email = {
      edit: { ...EDIT, subject: 'subject', html: 'htmlBody', simplifies: true },
      original: 'Hi',
      subject: 'Tset',
    }
    expect(messageState(email, 'Hi', 'Test')).toMatchObject({ edited: true, body: false, simplified: null })
    expect(messageState(email, 'Hi there', 'Tset')).toMatchObject({
      edited: true,
      body: true,
      simplified: 'Formatting will be simplified to paragraphs',
    })
    expect(messageState(email, 'Hi', '')).toMatchObject({ edited: true, problem: null })
  })

  it('shows the message and note of the kept line breaks only once the user picks them', () => {
    const breaks = { args: { content_type: 'text/plain' }, message: 'one\ntwo', format: 'Plain text', hint: 'Plain' }
    const plain = { ...request().plain, message: 'onetwo', format: 'Markdown: Slack joins 1 line break', breaks }
    const req = request({ plain: plain as PermissionRequest['plain'] })
    expect(editableMessage(req)?.breaks).toEqual(breaks)
    const p = req.plain
    expect(p === null ? null : keptPlain(p, false)).toMatchObject({ message: 'onetwo' })
    expect(p === null ? null : keptPlain(p, true)).toMatchObject({ message: 'one\ntwo', format: 'Plain text' })
  })

  it('sends on Ctrl or Cmd with Enter only', () => {
    expect(sendsOnKey({ key: 'Enter', ctrlKey: true, metaKey: false })).toBe(true)
    expect(sendsOnKey({ key: 'Enter', ctrlKey: false, metaKey: true })).toBe(true)
    expect(sendsOnKey({ key: 'Enter', ctrlKey: false, metaKey: false })).toBe(false)
  })
})
