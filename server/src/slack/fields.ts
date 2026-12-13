import { idsIn, mcpToolName, type SendFields } from '@seti/shared'
import { SLACK_ID } from '../policy/plain-slack.js'

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

/** The argument a Slack server's send carries its text in: an upload's comment, else its message. */
const bodyField = (tool: string) =>
  (mcpToolName(tool) ?? tool) === 'slack_complete_file_upload' ? 'initial_comment' : 'message'

/** Where a Slack server's send goes, the thread it answers, its text and when a schedule posts. */
export function slackSendFields(input: Record<string, unknown>, tool: string): SendFields {
  const field = bodyField(tool)
  const text = textOf(input[field])
  const postAt = input.post_at
  return {
    recipient: textOf(input.channel_id),
    thread: textOf(input.thread_ts),
    body: text === null ? null : { field, text },
    ...(typeof postAt === 'number' ? { postAt } : {}),
  }
}

/** The channel or person a call of Slack's server names, and those its message mentions. */
export function slackNamesIn(input: Record<string, unknown>): string[] {
  const target = textOf(input.channel_id)
  const body = `${textOf(input.message) ?? ''}\n${textOf(input.initial_comment) ?? ''}`
  return [...new Set([...(target === null ? [] : [target]), ...idsIn(body)])]
}

/** Where a marked client's send goes as written, the message it answers, and a message's text. */
export function slackClientSendFields(input: Record<string, unknown>): SendFields {
  const text = textOf(input.text)
  return {
    recipient: textOf(input.channel_id),
    thread: textOf(input.thread_ts) ?? textOf(input.timestamp),
    body: text === null ? null : { field: 'text', text },
  }
}

/** The Slack ids a marked client's call names: a destination given by id, and its text's mentions. */
export function slackClientNamesIn(input: Record<string, unknown>): string[] {
  const target = textOf(input.channel_id)
  const id = target !== null && SLACK_ID.test(target) ? [target] : []
  return [...new Set([...id, ...idsIn(textOf(input.text) ?? '')])]
}
