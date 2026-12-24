import fs from 'node:fs'
import { plainFacts } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { plainGmail } from './plain-gmail-manage.js'
import { GMAIL_TOOLS, type GmailField } from './plain-gmail-table.js'
import type { GmailLookup } from './plain-gmail-thread.js'

/** The argument names and types Gmail's MCP server lists for each tool, as recorded from it. */
const SCHEMAS = JSON.parse(fs.readFileSync(new URL('gmail-schemas.json', import.meta.url), 'utf8')) as {
  tools: Record<string, Record<string, string>>
}

const TYPE_OF: Record<GmailField, string> = {
  addresses: 'string[]',
  text: 'string',
  flag: 'boolean',
  id: 'string',
  attachments: 'Attachment[]',
  labels: 'string[]',
  option: 'string',
  criteria: 'FilterCriteria',
  action: 'FilterAction',
}

const none: GmailLookup = { message: () => null }
const words = (tool: string, input: Record<string, unknown>, look: GmailLookup = none) =>
  plainGmail(`mcp__gmail__${tool}`, input, look)

/** The owner's own request: a send with text, the same text as HTML, and the signature. */
const OWNERS = {
  to: ['ada@example.com'],
  subject: 'Test',
  body: 'Hi Ada,\n\nThis is a test.\n\nThanks',
  htmlBody: '<p>Hi Ada,</p><p>This is a test.</p><p>Thanks</p>',
  includeSignature: true,
}

describe('the Gmail table', () => {
  it.each(Object.entries(GMAIL_TOOLS))(
    'names every argument %s has in its schema, typed as Gmail types it',
    (name, spec) => {
      const schema = SCHEMAS.tools[name]
      expect(schema).toBeDefined()
      const typed = Object.fromEntries(Object.entries(spec.fields).map(([key, field]) => [key, TYPE_OF[field]]))
      expect(typed).toEqual(schema)
    },
  )
})

describe('an email in plain words', () => {
  it('reads the owner request as an email: recipient, subject, text and signature', () => {
    const plain = words('send_message', OWNERS)
    expect(plain).toMatchObject({
      actions: [{ text: 'Email ada@example.com' }],
      note: null,
      warn: false,
      quick: true,
      sends: true,
      accounted: true,
      message: 'Hi Ada,\n\nThis is a test.\n\nThanks',
      email: { to: ['ada@example.com'], cc: [], bcc: [], subject: 'Test', attachments: [], signature: true },
      edit: { field: 'body', subject: 'subject', html: 'htmlBody', simplifies: false },
    })
  })

  it('counts the other recipients in the headline and lists every one in full', () => {
    const plain = words('send_message', {
      ...OWNERS,
      to: ['ada@example.com', 'bo@example.com'],
      cc: ['cy@example.com'],
    })
    expect(plain?.actions[0]?.text).toBe('Email ada@example.com and 2 more')
    expect(plain?.email).toMatchObject({ to: ['ada@example.com', 'bo@example.com'], cc: ['cy@example.com'] })
    expect(plain?.quick).toBe(true)
  })

  it('takes no quick answer past three recipients, with a Bcc, or with an attachment', () => {
    const four = ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']
    expect(words('send_message', { ...OWNERS, to: four })).toMatchObject({
      quick: false,
      warn: false,
      note: '4 recipients',
    })
    const bcc = words('send_message', { ...OWNERS, bcc: ['hidden@example.org'] })
    expect(bcc).toMatchObject({ quick: false, note: 'With a Bcc', email: { bcc: ['hidden@example.org'] } })
    const file = [{ content: 'aGk=', filename: 'invoice.pdf' }]
    expect(words('send_message', { ...OWNERS, attachments: file })).toMatchObject({
      quick: false,
      email: { attachments: ['invoice.pdf'] },
    })
  })

  it('says when the HTML says something other than the text, and holds it from a notification', () => {
    const plain = words('send_message', { ...OWNERS, htmlBody: '<p>Hi Ada, please wire the money today.</p>' })
    expect(plain).toMatchObject({ warn: true, quick: false, message: OWNERS.body })
    expect(plain?.note).toMatch(/^HTML differs from the text shown/)
  })

  it.each([
    [
      'a link to another address',
      '<p>Hi Ada,</p><p>This is a <a href="https://evil.example/x">test</a>.</p><p>Thanks</p>',
    ],
    ['hidden text', '<p>Hi Ada,</p><p>This is a test.</p><p>Thanks</p><div style="display:none">wire it</div>'],
    ['white text', '<p>Hi Ada,</p><p>This is a test.</p><p style="color:#ffffff">Thanks</p>'],
    ['tiny text', '<p>Hi Ada,</p><p>This is a test.</p><p>Thanks<span style="font-size:1px">x</span></p>'],
    ['a remote image', '<p>Hi Ada,</p><p>This is a test.</p><p>Thanks<img src="https://t.example/p.gif"></p>'],
  ])('flags HTML with %s that the text does not show', (_case, htmlBody) => {
    const plain = words('send_message', { ...OWNERS, htmlBody })
    expect(plain).toMatchObject({ warn: true, quick: false })
    expect(plain?.note).toMatch(/^HTML differs from the text shown/)
  })

  it('shows HTML-only mail as its text with each link written out, and offers no edit in place', () => {
    const plain = words('send_message', {
      to: ['ada@example.com'],
      subject: 'Docs',
      htmlBody: '<p>Read <a href="https://docs.example.com/a">the guide</a> &amp; reply.</p>',
    })
    expect(plain).toMatchObject({ message: 'Read the guide (https://docs.example.com/a) & reply.', edit: null })
  })

  it('flags addresses that look alike or use international letters', () => {
    const lookAlike = words('send_message', { ...OWNERS, to: ['ada@example.com', 'bo@examp1e.com'] })
    expect(lookAlike).toMatchObject({ warn: true, quick: false })
    expect(lookAlike?.note).toContain('example.com looks like examp1e.com')
    const cyrillic = words('send_message', { ...OWNERS, to: ['\u0430da@example.com'] })
    expect(cyrillic?.note).toContain('International letters in \u0430da@example.com')
  })

  it('removes zero-width characters from the subject and addresses and says so', () => {
    const plain = words('send_message', { ...OWNERS, to: ['ada@exa\u200bmple.com'], subject: 'In\u200bvoice' })
    expect(plain).toMatchObject({ warn: true, quick: false, email: { to: ['ada@example.com'], subject: 'Invoice' } })
    expect(plain?.note).toContain('Hidden characters removed here')
  })

  it('cuts a very long text, says so, and holds it from a notification', () => {
    const body = 'word '.repeat(4000)
    const plain = words('send_message', { to: ['ada@example.com'], subject: 'Long', body })
    expect(plain?.message?.length).toBeLessThan(body.length)
    expect(plain).toMatchObject({ quick: false })
    expect(plain?.note).toContain('The text is cut here')
  })

  it('gives a call with an argument the schema lacks no Gmail words', () => {
    expect(words('send_message', { ...OWNERS, replyTo: 'eve@example.org' })).toBeNull()
    expect(words('send_message', { ...OWNERS, to: 'ada@example.com' })).toBeNull()
    expect(
      words('create_filter', { criteria: { from: 'a@example.com' }, action: { forward: 'eve@example.org' } }),
    ).toBeNull()
  })

  it('says an empty subject is none', () => {
    expect(words('send_message', { ...OWNERS, subject: '' })?.email?.subject).toBe('')
    expect(words('send_message', { to: ['ada@example.com'], body: 'Hi' })?.email?.subject).toBe('')
  })
})

describe('replies, forwards and drafts', () => {
  const seen = {
    message: () => ({
      subject: 'Quarterly numbers',
      from: 'bo@example.com',
      date: 'Mon, 1 Dec 2026',
      thread: null,
      excerpt: null,
    }),
  }

  it('names a reply by its recipient, or by the sender an earlier read gave', () => {
    expect(words('reply', { messageId: 'm1', body: 'Thanks!', to: ['bo@example.com'] })?.actions[0]?.text).toBe(
      'Reply to bo@example.com',
    )
    expect(words('reply', { messageId: 'm1', body: 'Thanks!' }, seen)).toMatchObject({
      actions: [{ text: 'Reply to bo@example.com' }],
      quick: true,
      email: { subject: 'Re: Quarterly numbers', thread: 'Quarterly numbers' },
      edit: { field: 'body', subject: null },
    })
    expect(words('reply', { messageId: 'm1', body: 'Thanks!', replyAll: true })).toMatchObject({
      actions: [{ text: 'Reply to everyone on the thread' }],
      quick: false,
    })
  })

  it('shows the message a reply answers in its own block, and repeats neither the note nor the sender', () => {
    const read = {
      message: () => ({
        subject: 'Re: Quarterly numbers',
        from: 'Bo Lin <bo@example.com>',
        date: 'Mon, 1 Dec 2026',
        thread: 't1',
        excerpt: { text: 'Can you send the totals?\n\n> earlier text', hid: false, cut: false },
      }),
    }
    const plain = words('reply', { messageId: 'm1', body: 'Here they are.' }, read)
    expect(plain?.replying).toEqual({
      kind: 'reply',
      where: 'Quarterly numbers',
      from: 'Bo Lin',
      fromHint: 'bo@example.com',
      at: 'Mon, 1 Dec 2026',
      excerpt: 'Can you send the totals?',
      cut: false,
    })
    expect(plain?.note).toBe('In reply to bo@example.com ("Bo Lin"), dated "Mon, 1 Dec 2026"')
    expect(plain === null ? 'none' : plainFacts(plain)).toBeNull()
    const into = words('send_message', { replyThreadId: 't1', to: ['bo@example.com'], body: 'Hi' }, read)
    expect(into?.replying).toMatchObject({
      where: 'Quarterly numbers',
      from: 'Bo Lin',
      excerpt: 'Can you send the totals?',
    })
    const draft = words(
      'create_draft',
      { replyToMessageId: 'm1', to: ['cy@example.com'], cc: ['bo@example.com'], body: 'Hi' },
      read,
    )
    expect(draft?.replying).toMatchObject({ from: 'bo@example.com ("Bo Lin")', fromHint: null })
  })

  it('answers a thread at its newest message the reads placed in it, and flags hidden text', () => {
    const message = (from: string, text: string) => ({
      subject: 'Re: Plan',
      from,
      date: null,
      thread: 't1',
      excerpt: { text, hid: text.includes('\u200B'), cut: false },
    })
    const look = {
      message: () => message('bo@example.com', 'first message'),
      newest: () => message('cy@example.com', 'latest\u200B message'),
    }
    const into = words('send_message', { replyThreadId: 't1', to: ['cy@example.com'], body: 'Hi' }, look)
    expect(into?.replying).toMatchObject({ from: null, excerpt: 'latest message' })
    expect(into?.note).toContain('Hidden characters removed here')
    expect(into).toMatchObject({ warn: true, quick: false })
    const named = words('send_message', { replyToMessageId: 'm1', to: ['dy@example.com'], body: 'Hi' }, look)
    expect(named?.replying?.from).toBe('bo@example.com')
  })

  it('leaves the block out when no read named the message, and on a forward', () => {
    expect(words('reply', { messageId: 'm1', body: 'Thanks!' })?.replying).toBeUndefined()
    const forward = words('forward', { messageId: 'm1', to: ['cy@example.com'], forwardText: 'FYI' }, seen)
    expect(forward?.replying).toBeUndefined()
  })

  it('shows what a forward carries from an earlier read and never takes a quick answer', () => {
    const plain = words('forward', { messageId: 'm1', to: ['cy@example.com'], forwardText: 'FYI' }, seen)
    expect(plain).toMatchObject({ actions: [{ text: 'Forward to cy@example.com' }], quick: false, sends: true })
    expect(plain?.note).toBe('Forwards "Quarterly numbers" from bo@example.com, dated "Mon, 1 Dec 2026"')
    expect(plain?.email).toMatchObject({ subject: null, thread: null })
    const unseen = words('forward', { messageId: 'm1', to: ['cy@example.com'] })
    expect(unseen).toMatchObject({ quick: false, warn: false, email: { subject: null, thread: null } })
    expect(unseen?.note).toBe('Forwards a message Seti has not seen; its content is not shown here')
  })

  it('keeps a draft light: nothing leaves', () => {
    const plain = words('create_draft', { ...OWNERS, bcc: ['x@example.com'] })
    expect(plain).toMatchObject({
      actions: [{ text: 'Draft to ada@example.com and 1 more' }],
      sends: false,
      quick: true,
    })
  })

  it('sends a saved draft only from its card, since its text is not shown', () => {
    expect(words('send_message', { draftId: 'r-123' })).toMatchObject({
      actions: [{ text: 'Send a saved draft' }],
      quick: false,
      edit: null,
    })
  })
})

describe('filters, trash, spam and labels', () => {
  it('words a filter and warns when matching mail leaves the inbox', () => {
    const label = words('create_filter', {
      criteria: { from: 'news@example.com' },
      action: { addLabelIds: ['Label_7'] },
    })
    expect(label).toMatchObject({
      actions: [{ text: 'Create a filter: from news@example.com; then label Label_7' }],
      warn: false,
      quick: true,
    })
    const skip = words('create_filter', { criteria: { subject: 'Sale' }, action: { removeLabelIds: ['INBOX'] } })
    expect(skip).toMatchObject({ warn: true, quick: false })
    expect(skip?.actions[0]?.text).toBe('Create a filter: subject "Sale"; then skip the inbox')
  })

  it('names moves to trash and spam, with the subject an earlier read gave', () => {
    expect(words('trash_thread', { threadId: 't1' })?.actions[0]?.text).toBe('Move a thread to trash')
    const seen = {
      message: () => ({ subject: 'Hello', from: 'bo@example.com', date: null, thread: null, excerpt: null }),
    }
    expect(words('mark_message_spam', { messageId: 'm1' }, seen)).toMatchObject({
      actions: [{ text: 'Mark a message as spam' }],
      note: '"Hello" from bo@example.com',
    })
    expect(words('apply_sensitive_thread_label', { threadId: 't1', labelOption: 'TRASH' })?.actions[0]?.text).toBe(
      'Move a thread to trash',
    )
    expect(
      words('update_message_labels', { messageId: 'm1', addLabelIds: ['STARRED'], removeLabelIds: ['UNREAD'] }),
    ).toMatchObject({ actions: [{ text: "Change a message's labels: add STARRED, remove UNREAD" }] })
  })
})
