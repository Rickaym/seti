import type { AnswerPermissionInput, PermissionRequest } from '@seti/shared'
import { HttpError } from './http.js'
import { withFields } from './permission-edits.js'
import { plainCall } from './request-plain-call.js'

const count = (n: number) => n.toLocaleString('en-US')

/**
 * The checks a send's edited text gets before it goes: not empty, within the destination's
 * length, still wholly accounted for, and no new careful read unless the user saw the card's.
 */
async function checkSend(
  request: PermissionRequest,
  call: Record<string, unknown>,
  { text, max, careful }: { text: string; max: number; careful: boolean },
): Promise<void> {
  if (text.trim() === '') {
    throw new HttpError(400, 'A message cannot be empty')
  }
  if (text.length > max) {
    throw new HttpError(400, `The message has ${count(text.length)} characters; it can have at most ${count(max)}`)
  }
  const plain = await plainCall(request.task_id, request.tool_name, call)
  if (plain?.accounted !== true) {
    throw new HttpError(409, 'Seti cannot put the edited send in plain words; change it with Edit instead')
  }
  if (request.plain?.quick === true && !plain.quick && !careful) {
    const why = plain.note === null ? '' : ` (${plain.note})`
    throw new HttpError(409, `Your edit needs a careful read${why}; send it from its card`)
  }
}

/**
 * The text fields an answer changes: the call's fields as given, or, from `text`, the send's
 * message argument alone, which an allow checks again as a send. Every other argument stays.
 */
export async function answerFields(
  request: PermissionRequest,
  original: Record<string, unknown>,
  input: AnswerPermissionInput,
): Promise<Record<string, string>> {
  if (input.text === undefined) {
    return input.fields ?? {}
  }
  if (input.fields !== undefined) {
    throw new HttpError(400, "Send the message's text or the call's fields, not both")
  }
  const edit = request.plain?.edit ?? null
  if (!request.editable || edit === null) {
    throw new HttpError(409, "This request's message cannot be edited; allow or deny it as it is")
  }
  const fields = { [edit.field]: input.text }
  if (input.decision !== 'deny' && original[edit.field] !== input.text) {
    const careful = input.careful ?? false
    await checkSend(request, withFields(original, fields), { text: input.text, max: edit.max, careful })
  }
  return fields
}
