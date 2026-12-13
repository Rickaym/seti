import { mcpToolName, type SendFields } from '@seti/shared'

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one.trim() !== '') : []

/** The message a Gmail call answers: a reply's message, or the thread a new send joins. */
function answered(tool: string, input: Record<string, unknown>): string | null {
  if (tool === 'reply') {
    return textOf(input.messageId)
  }
  return tool === 'send_message' ? (textOf(input.replyThreadId) ?? textOf(input.replyToMessageId)) : null
}

/** Who a Gmail send goes to, what it answers, its editable text, its subject and its copies. */
export function gmailSendFields(input: Record<string, unknown>, tool: string): SendFields {
  const name = mcpToolName(tool) ?? tool
  const field = name === 'forward' ? 'forwardText' : 'body'
  const text = textOf(input[field])
  const to = listOf(input.to)
  const subject = textOf(input.subject)
  const copies = [...listOf(input.cc), ...listOf(input.bcc)]
  return {
    recipient: to.length === 0 ? null : to.join(', '),
    thread: answered(name, input),
    body: text === null ? null : { field, text },
    ...(subject === null ? {} : { subject }),
    ...(copies.length === 0 ? {} : { copies }),
  }
}
