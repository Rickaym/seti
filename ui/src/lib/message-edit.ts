import {
  notifiesEveryone,
  type KeepBreaks,
  type MessageEdit,
  type PermissionRequest,
  type RequestPlain,
} from '@seti/shared'

/** A message the user may edit in place: its argument, and its text as the call sends it. */
export interface EditableMessage {
  edit: MessageEdit
  original: string
  /** An email's subject as the call sends it, empty for none; null when the call sets none. */
  subject: string | null
  /** How the send keeps line breaks its destination would join; null when it joins none. */
  breaks: KeepBreaks | null
}

/** The call's arguments as the request carries them; empty when they do not parse. */
function argumentsOf(request: PermissionRequest): Record<string, unknown> {
  try {
    const input: unknown = JSON.parse(request.input)
    return typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The message as the call passes it: one argument of a sender's command, or its own argument. */
const messageOf = (edit: MessageEdit, call: Record<string, unknown>): unknown =>
  edit.argv === undefined ? call[edit.field] : edit.argv.value

/** The send's message as the call carries it, where the request lets the user edit it in place. */
export function editableMessage(request: PermissionRequest | null): EditableMessage | null {
  const edit = request?.plain?.edit ?? null
  if (request === null || edit === null || !request.editable || request.plain?.message === null) {
    return null
  }
  const call = argumentsOf(request)
  const value = messageOf(edit, call)
  if (typeof value !== 'string') {
    return null
  }
  const breaks = request.plain?.breaks ?? null
  if (edit.subject === null) {
    return { edit, original: value, subject: null, breaks }
  }
  const subject = call[edit.subject]
  return { edit, original: value, subject: typeof subject === 'string' ? subject : '', breaks }
}

/** The request's words as the send will go: with its line breaks kept once the user picks that. */
export function keptPlain(plain: RequestPlain, keep: boolean): RequestPlain {
  const breaks = plain.breaks
  return keep && breaks !== undefined ? { ...plain, format: breaks.format, message: breaks.message } : plain
}

/** What an edit did to the message: changed, stopped it from sending, or asked for a careful read. */
export interface MessageState {
  /** Whether the message or the subject changed. */
  edited: boolean
  /** Whether the message itself changed. */
  body: boolean
  /** Why the message cannot go as it is; null when it can. */
  problem: string | null
  /** A line about a broadcast the edit added, which only the card's Send may send. */
  careful: string | null
  /** What an edited email loses: its HTML formatting, which Seti writes again as paragraphs. */
  simplified: string | null
}

const count = (n: number) => n.toLocaleString('en-US')

function problemOf(value: string, max: number): string | null {
  if (value.trim() === '') {
    return 'A message cannot be empty'
  }
  const over = value.length - max
  return over > 0 ? `${count(over)} characters over the limit of ${count(max)}` : null
}

const SIMPLIFIED = 'Formatting will be simplified to paragraphs'

export function messageState(
  message: Pick<EditableMessage, 'edit' | 'original' | 'subject'>,
  value: string,
  subject: string | null = null,
): MessageState {
  const body = value !== message.original
  const edited = body || (subject !== null && subject !== message.subject)
  if (!body) {
    return { edited, body, problem: null, careful: null, simplified: null }
  }
  const problem = problemOf(value, message.edit.max)
  const added = message.edit.broadcasts && notifiesEveryone(value) && !notifiesEveryone(message.original)
  const careful = added ? 'Your edit notifies everyone in the channel' : null
  return { edited, body, problem, careful, simplified: message.edit.simplifies ? SIMPLIFIED : null }
}

/** Whether a key press sends: Ctrl or Cmd with Enter. Enter alone adds a line. */
export const sendsOnKey = (event: { key: string; ctrlKey: boolean; metaKey: boolean }) =>
  event.key === 'Enter' && (event.ctrlKey || event.metaKey)
