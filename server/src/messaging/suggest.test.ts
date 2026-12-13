import { describe, expect, it } from 'vitest'
import type { DeclaredProperty } from '../policy/send-fields.js'
import { suggestFields, suggestKind } from './suggest.js'

const tool = (name: string, description = '', readOnly = false, destructive = false) => ({
  name,
  description,
  read_only: readOnly,
  destructive,
})

const text = (name: string, types = ['string']): DeclaredProperty => ({ name, description: '', types, maxLength: null })

describe('suggesting what each tool does', () => {
  it('suggests a send for a tool that says it sends, by name or description', () => {
    expect(suggestKind(tool('post_note'))).toBe('send')
    expect(suggestKind(tool('send_email'))).toBe('send')
    expect(suggestKind(tool('reply'))).toBe('send')
    expect(suggestKind(tool('note', 'Sends a note to a room'))).toBe('send')
    expect(suggestKind(tool('notify_room', 'Notifies everyone', true))).toBe('send')
  })

  it("suggests a change of the user's account for drafts, labels, the trash and marks", () => {
    expect(suggestKind(tool('create_draft'))).toBe('manage')
    expect(suggestKind(tool('add_label'))).toBe('manage')
    expect(suggestKind(tool('trash_message'))).toBe('manage')
    expect(suggestKind(tool('mark_messages_read'))).toBe('manage')
    expect(suggestKind(tool('archiveThread'))).toBe('manage')
    expect(suggestKind(tool('archive_and_send'))).toBe('send')
  })

  it('suggests a thread fetch or a read only for a tool whose name or annotation says it reads', () => {
    expect(suggestKind(tool('get_thread'))).toBe('thread')
    expect(suggestKind(tool('conversations_replies', 'Gets the replies of a conversation', true))).toBe('thread')
    expect(suggestKind(tool('list_rooms'))).toBe('read')
    expect(suggestKind(tool('search_messages'))).toBe('read')
    expect(suggestKind(tool('rooms', 'Rooms the user is in', true))).toBe('read')
  })

  it('suggests a send for anything unclear, a destructive read-only tool included', () => {
    expect(suggestKind(tool('do_thing'))).toBe('send')
    expect(suggestKind(tool('delete_message'))).toBe('send')
    expect(suggestKind(tool('update_room'))).toBe('send')
    expect(suggestKind(tool('rooms', 'Rooms', true, true))).toBe('send')
  })

  it('gives the same answer every time for the same tool', () => {
    const one = tool('room_history', 'History of a room', true)
    expect(new Set(Array.from({ length: 5 }, () => suggestKind(one)))).toEqual(new Set(['thread']))
  })
})

describe('suggesting the arguments of a send', () => {
  it('names the recipient, thread, message, subject and copies from the argument names', () => {
    const fields = suggestFields([
      text('room'),
      text('thread_id'),
      text('body'),
      text('title'),
      text('cc', ['array', 'array[]string']),
      text('limit', ['number']),
    ])
    expect(fields).toEqual({ recipient: 'room', thread: 'thread_id', body: 'body', subject: 'title', copies: 'cc' })
  })

  it('leaves out a part no argument fits, and never takes the thread as the recipient', () => {
    expect(suggestFields([text('parent_message'), text('text')])).toEqual({ thread: 'parent_message', body: 'text' })
    expect(suggestFields([])).toEqual({})
    expect(suggestFields([text('from'), text('query')])).toEqual({})
  })
})
