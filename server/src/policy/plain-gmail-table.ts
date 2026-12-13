import { isRecord, type MessagingTools } from '@seti/shared'

/** What a Gmail call does, which decides its headline and whether it sends. */
export type GmailVerb =
  | 'send'
  | 'reply'
  | 'forward'
  | 'draft'
  | 'redraft'
  | 'filter'
  | 'trash'
  | 'untrash'
  | 'spam'
  | 'unspam'
  | 'sensitive'
  | 'label'
  | 'unlabel'
  | 'relabel'

/** The kind of value an argument holds, as Gmail's own schema types it. */
export type GmailField =
  'addresses' | 'text' | 'flag' | 'id' | 'attachments' | 'labels' | 'option' | 'criteria' | 'action'

const MAIL = {
  to: 'addresses',
  cc: 'addresses',
  bcc: 'addresses',
  htmlBody: 'text',
  attachments: 'attachments',
} as const satisfies Record<string, GmailField>

const MESSAGE = { messageId: 'id' } as const
const THREAD = { threadId: 'id' } as const

/** A Gmail tool as Seti words it: what it does, and the type of each argument its schema has. */
export interface GmailSpec {
  verb: GmailVerb
  fields: Readonly<Record<string, GmailField>>
}

/** Each Gmail tool Seti words, with every argument its schema has; any other shows generic. */
export const GMAIL_TOOLS: Readonly<Record<string, GmailSpec>> = {
  send_message: {
    verb: 'send',
    fields: {
      ...MAIL,
      subject: 'text',
      body: 'text',
      includeSignature: 'flag',
      draftId: 'id',
      replyThreadId: 'id',
      replyToMessageId: 'id',
    },
  },
  reply: { verb: 'reply', fields: { ...MAIL, ...MESSAGE, body: 'text', includeSignature: 'flag', replyAll: 'flag' } },
  forward: { verb: 'forward', fields: { ...MAIL, ...MESSAGE, forwardText: 'text', includeSignature: 'flag' } },
  create_draft: {
    verb: 'draft',
    fields: { ...MAIL, subject: 'text', body: 'text', includeSignature: 'flag', replyToMessageId: 'id' },
  },
  update_draft: { verb: 'redraft', fields: { ...MAIL, subject: 'text', body: 'text', draftId: 'id' } },
  create_filter: { verb: 'filter', fields: { criteria: 'criteria', action: 'action' } },
  trash_message: { verb: 'trash', fields: MESSAGE },
  trash_thread: { verb: 'trash', fields: THREAD },
  untrash_message: { verb: 'untrash', fields: MESSAGE },
  untrash_thread: { verb: 'untrash', fields: THREAD },
  mark_message_spam: { verb: 'spam', fields: MESSAGE },
  mark_thread_spam: { verb: 'spam', fields: THREAD },
  unmark_message_spam: { verb: 'unspam', fields: MESSAGE },
  unmark_thread_spam: { verb: 'unspam', fields: THREAD },
  apply_sensitive_message_label: { verb: 'sensitive', fields: { ...MESSAGE, labelOption: 'option' } },
  apply_sensitive_thread_label: { verb: 'sensitive', fields: { ...THREAD, labelOption: 'option' } },
  label_message: { verb: 'label', fields: { ...MESSAGE, labelIds: 'labels' } },
  label_thread: { verb: 'label', fields: { ...THREAD, labelIds: 'labels' } },
  unlabel_message: { verb: 'unlabel', fields: { ...MESSAGE, labelIds: 'labels' } },
  unlabel_thread: { verb: 'unlabel', fields: { ...THREAD, labelIds: 'labels' } },
  update_message_labels: {
    verb: 'relabel',
    fields: { ...MESSAGE, addLabelIds: 'labels', removeLabelIds: 'labels' },
  },
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === 'string')

type Check = (value: unknown) => boolean

/** An object whose every key is one the schema names, each of the type it takes. */
const shaped =
  (checks: Readonly<Record<string, Check>>): Check =>
  (value) =>
    isRecord(value) && Object.entries(value).every(([key, one]) => checks[key]?.(one) === true)

const str: Check = (value) => typeof value === 'string'
const bool: Check = (value) => typeof value === 'boolean'

/** Gmail's own Attachment, FilterCriteria and FilterAction shapes, key by key. */
const ATTACHMENT = shaped({ content: str, filename: str, id: str, inline: bool, mimeType: str })
const CRITERIA = shaped({
  containWords: strings,
  doesNotContainWords: strings,
  from: str,
  hasAttachment: bool,
  query: str,
  size: (value) => Number.isInteger(value),
  sizeComparison: (value) => value === 'SMALLER' || value === 'LARGER',
  subject: str,
  to: str,
})
const ACTION = shaped({ addLabelIds: strings, removeLabelIds: strings })

const VALID: Readonly<Record<GmailField, Check>> = {
  addresses: strings,
  text: str,
  flag: bool,
  id: (value) => typeof value === 'string' && /^[\w-]{1,200}$/.test(value),
  attachments: (value) => Array.isArray(value) && value.every(ATTACHMENT),
  labels: strings,
  option: (value) => value === 'TRASH' || value === 'SPAM',
  criteria: CRITERIA,
  action: ACTION,
}

/** The Gmail tool a call names; undefined for any other. Its server's identity is checked apart. */
export function gmailTool(tool: string): string | undefined {
  const [prefix, server, ...rest] = tool.split('__')
  const name = rest.join('__')
  return prefix === 'mcp' && server !== undefined && name in GMAIL_TOOLS ? name : undefined
}

/** Every argument is one the tool's schema names, of the type it takes. */
export function accountedGmail(fields: Readonly<Record<string, GmailField>>, input: Record<string, unknown>): boolean {
  return Object.entries(input).every(([key, value]) => {
    const field = fields[key]
    return field !== undefined && (value === undefined || VALID[field](value))
  })
}

const SENDS: ReadonlySet<GmailVerb> = new Set(['send', 'reply', 'forward'])

const named = (sends: boolean) =>
  Object.entries(GMAIL_TOOLS).flatMap(([name, spec]) => (SENDS.has(spec.verb) === sends ? [name] : []))

/** Gmail's tools by what they do: a send, reply or forward puts mail before people. */
export const GMAIL_PATTERNS: MessagingTools = {
  send: named(true),
  read: ['search_threads', 'get_message', 'list_labels', 'list_drafts', 'get_draft', 'list_filters'],
  thread: ['get_thread'],
  manage: named(false),
}
