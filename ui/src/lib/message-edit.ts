import { notifiesEveryone, type MessageEdit, type PermissionRequest } from '@seti/shared'

/** A message the user may edit in place: its argument, and its text as the call sends it. */
export interface EditableMessage {
  edit: MessageEdit
  original: string
}

/** The send's message as the call carries it, where the request lets the user edit it in place. */
export function editableMessage(request: PermissionRequest | null): EditableMessage | null {
  const edit = request?.plain?.edit ?? null
  if (request === null || edit === null || !request.editable || request.plain?.message === null) {
    return null
  }
  try {
    const input: unknown = JSON.parse(request.input)
    const value = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[edit.field] : null
    return typeof value === 'string' ? { edit, original: value } : null
  } catch {
    return null
  }
}

/** What an edit did to the message: changed, stopped it from sending, or asked for a careful read. */
export interface MessageState {
  edited: boolean
  /** Why the message cannot go as it is; null when it can. */
  problem: string | null
  /** A line about a broadcast the edit added, which only the card's Send may send. */
  careful: string | null
}

const count = (n: number) => n.toLocaleString('en-US')

function problemOf(value: string, max: number): string | null {
  if (value.trim() === '') {
    return 'A message cannot be empty'
  }
  const over = value.length - max
  return over > 0 ? `${count(over)} characters over the limit of ${count(max)}` : null
}

export function messageState(message: EditableMessage, value: string): MessageState {
  const edited = value !== message.original
  if (!edited) {
    return { edited, problem: null, careful: null }
  }
  const problem = problemOf(value, message.edit.max)
  const added = message.edit.broadcasts && notifiesEveryone(value) && !notifiesEveryone(message.original)
  return { edited, problem, careful: added ? 'Your edit notifies everyone in the channel' : null }
}

/** Whether a key press sends: Ctrl or Cmd with Enter. Enter alone adds a line. */
export const sendsOnKey = (event: { key: string; ctrlKey: boolean; metaKey: boolean }) =>
  event.key === 'Enter' && (event.ctrlKey || event.metaKey)
