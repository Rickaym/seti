import { isRecord, type SentPlace } from '@seti/shared'

const LINK = /https:\/\/([a-z0-9-]+)\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})([?][^\s)"'<>\]]*)?/i
const THREAD_QUERY = /[?&]thread_ts=(\d{10}\.\d{6})/
const TS = /^\d{10}\.\d{6}$/
const CHANNEL = /^[A-Z0-9]{8,}$/
/** The tool of Slack's server that posts a message now: the one send whose thread Seti follows. */
const POST = 'slack_send_message'
/** The send of a Slack server the user marked as theirs, and the one answer it gives on success. */
const CLIENT_SEND = 'conversations_add_message'
const CLIENT_ANSWER =
  /^Successfully posted message to channel ([CGD][A-Z0-9]{8,11})(?: in thread (\d{10}\.\d{6}))? \(ts=(\d{10}\.\d{6})\)$/

const tsOf = (value: unknown): string | null => (typeof value === 'string' && TS.test(value) ? value : null)

function jsonOf(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text.trim())
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** The message a Web API chat.postMessage answer reports, as `{ok, channel, ts, message}`. */
function fromApiAnswer(answer: Record<string, unknown>, inputThread: string | null): SentPlace | null {
  const ts = tsOf(answer.ts)
  const channel = typeof answer.channel === 'string' && CHANNEL.test(answer.channel) ? answer.channel : null
  if (answer.ok !== true || ts === null || channel === null) {
    return null
  }
  const message = isRecord(answer.message) ? answer.message : {}
  const thread = tsOf(message.thread_ts) ?? inputThread ?? ts
  return { container: channel, thread, message: ts, url: null, addressees: [] }
}

/** The message a Slack message link names, such as an MCP server's answer carries. */
function fromLink(text: string, inputThread: string | null): SentPlace | null {
  const link = LINK.exec(text)
  if (link === null) {
    return null
  }
  const [url, space = '', channel = '', seconds = '', micros = '', query = ''] = link
  const ts = `${seconds}.${micros}`
  const thread = THREAD_QUERY.exec(query)?.[1] ?? inputThread ?? ts
  return { space: space.toLowerCase(), container: channel.toUpperCase(), thread, message: ts, url, addressees: [] }
}

/**
 * The Slack message a successful send's answer reports: a Web API answer, else the first Slack
 * message link, also inside JSON that escapes its slashes. Null when it names no channel and ts.
 */
export function slackAnswerPlace(input: Record<string, unknown>, result: string): SentPlace | null {
  const inputThread = tsOf(input.thread_ts)
  const answer = jsonOf(result)
  const unescaped = result.replaceAll('\\/', '/')
  return (answer === null ? null : fromApiAnswer(answer, inputThread)) ?? fromLink(unescaped, inputThread)
}

/** The message a Web API chat.postMessage answer reports, and no link the answer's text holds. */
export function slackApiAnswerPlace(thread: string | null, result: string): SentPlace | null {
  const answer = jsonOf(result)
  return answer === null ? null : fromApiAnswer(answer, tsOf(thread))
}

/** Where a message Slack's server posted now went; null for a schedule, an upload or a draft. */
export function slackSentIn(tool: string, input: Record<string, unknown>, result: string): SentPlace | null {
  return tool === POST ? slackAnswerPlace(input, result) : null
}

/** Where a marked client's message went, from its one success answer, as in `... C1 (ts=1.2)`. */
export function slackClientSentIn(tool: string, input: Record<string, unknown>, result: string): SentPlace | null {
  const answer = tool === CLIENT_SEND ? CLIENT_ANSWER.exec(result.trim()) : null
  if (answer === null) {
    return null
  }
  const [, channel = '', thread, ts = ''] = answer
  return { container: channel, thread: thread ?? tsOf(input.thread_ts) ?? ts, message: ts, url: null, addressees: [] }
}
