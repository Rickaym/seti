import type { PermissionRequest } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { editableMessage, messageState, sendsOnKey } from '@/lib/message-edit'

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
    expect(editableMessage(request())).toEqual({ edit: EDIT, original: 'Hi <@U0123456789>' })
  })

  it('is offered only where the server lets the call be edited and words its message', () => {
    expect(editableMessage(request({ editable: false }))).toBeNull()
    expect(editableMessage(request({ plain: null }))).toBeNull()
    expect(editableMessage(null)).toBeNull()
  })

  it('stops an empty or too long message, and marks a broadcast the edit adds', () => {
    const message = { edit: EDIT, original: 'Hi' }
    expect(messageState(message, 'Hi')).toEqual({ edited: false, problem: null, careful: null })
    expect(messageState(message, ' ').problem).toBe('A message cannot be empty')
    expect(messageState(message, 'x'.repeat(25)).problem).toBe('5 characters over the limit of 20')
    expect(messageState(message, 'Hi @here').careful).toBe('Your edit notifies everyone in the channel')
    expect(messageState({ edit: EDIT, original: 'Hi @here' }, 'Hey @here').careful).toBeNull()
    expect(messageState({ edit: { ...EDIT, broadcasts: false }, original: 'Hi' }, 'Hi @here').careful).toBeNull()
  })

  it('sends on Ctrl or Cmd with Enter only', () => {
    expect(sendsOnKey({ key: 'Enter', ctrlKey: true, metaKey: false })).toBe(true)
    expect(sendsOnKey({ key: 'Enter', ctrlKey: false, metaKey: true })).toBe(true)
    expect(sendsOnKey({ key: 'Enter', ctrlKey: false, metaKey: false })).toBe(false)
  })
})
