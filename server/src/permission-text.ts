import { emailHtml, type AnswerPermissionInput, type MessageEdit, type PermissionRequest } from '@seti/shared'
import { HttpError } from './http.js'
import { withFields } from './permission-edits.js'
import { plainCall } from './request-plain-call.js'

const count = (n: number) => n.toLocaleString('en-US')

/**
 * The fields an in-place edit may set although the call left them out: an email's subject, and
 * the arguments that keep a send's line breaks, such as a Slack message's content type.
 */
export const editAdds = (request: PermissionRequest): string[] => {
  const subject = request.plain?.edit?.subject ?? null
  const breaks = Object.keys(request.plain?.breaks?.args ?? {})
  return subject === null ? breaks : [subject, ...breaks]
}

function checkText(text: string | undefined, max: number): void {
  if (text === undefined) {
    return
  }
  if (text.trim() === '') {
    throw new HttpError(400, 'A message cannot be empty')
  }
  if (text.length > max) {
    throw new HttpError(400, `The message has ${count(text.length)} characters; it can have at most ${count(max)}`)
  }
}

/**
 * The checks a send's edited text gets before it goes: not empty, within the destination's
 * length, a subject on one line, still wholly accounted for, and no new careful read unless the
 * user saw the card's.
 */
async function checkSend(
  request: PermissionRequest,
  call: Record<string, unknown>,
  { input, max }: { input: AnswerPermissionInput; max: number },
): Promise<void> {
  checkText(input.text, max)
  if (input.subject !== undefined && /[\r\n]/.test(input.subject)) {
    throw new HttpError(400, 'A subject is one line')
  }
  const plain = await plainCall(request.task_id, request.tool_name, call)
  if (plain?.accounted !== true) {
    throw new HttpError(409, 'Seti cannot put the edited send in plain words; change it with Edit instead')
  }
  if (request.plain?.quick === true && !plain.quick && input.careful !== true) {
    const why = plain.note === null ? '' : ` (${plain.note})`
    throw new HttpError(409, `Your edit needs a careful read${why}; send it from its card`)
  }
}

/**
 * The fields an in-place edit sets: the message, the subject, the HTML written again from an
 * edited message, so the email's text and HTML cannot say different things, and the arguments
 * that keep the message's line breaks when the user picked them.
 */
function editedFields(
  request: PermissionRequest,
  edit: MessageEdit,
  original: Record<string, unknown>,
  input: AnswerPermissionInput,
) {
  if (input.subject !== undefined && edit.subject === null) {
    throw new HttpError(400, 'This request has no subject to edit')
  }
  const breaks = request.plain?.breaks
  if (input.keep_breaks === true && breaks === undefined) {
    throw new HttpError(400, "This request's message keeps its line breaks already")
  }
  const fields: Record<string, string> = input.keep_breaks === true ? { ...breaks?.args } : {}
  if (input.text !== undefined) {
    fields[edit.field] = input.text
    if (edit.html !== null && original[edit.field] !== input.text) {
      fields[edit.html] = emailHtml(input.text)
    }
  }
  if (input.subject !== undefined && edit.subject !== null) {
    fields[edit.subject] = input.subject
  }
  return fields
}

/**
 * The text fields an answer changes: the call's fields as given, or, from `text`, `subject` and
 * `keep_breaks`, the send's message, subject and the arguments that keep its line breaks, which
 * an allow checks again as a send. Every other argument stays as the agent sent it.
 */
export async function answerFields(
  request: PermissionRequest,
  original: Record<string, unknown>,
  input: AnswerPermissionInput,
): Promise<Record<string, string>> {
  if (input.text === undefined && input.subject === undefined && input.keep_breaks !== true) {
    return input.fields ?? {}
  }
  if (input.fields !== undefined) {
    throw new HttpError(400, "Send the message's text or the call's fields, not both")
  }
  const edit = request.plain?.edit ?? null
  if (!request.editable || edit === null) {
    throw new HttpError(409, "This request's message cannot be edited; allow or deny it as it is")
  }
  const fields = editedFields(request, edit, original, input)
  const changed = Object.keys(fields).some((key) => original[key] !== fields[key])
  if (input.decision !== 'deny' && changed) {
    await checkSend(request, withFields(original, fields, editAdds(request)), { input, max: edit.max })
  }
  return fields
}
