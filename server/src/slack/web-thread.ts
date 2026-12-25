import { clip, isRecord, withoutHidden } from '@seti/shared'
import { jsonOf } from '../gmail/http.js'
import { HttpError } from '../http.js'
import { isConversation, isSlackTs } from '../sources/refs.js'

const MAX_BYTES = 512 * 1024
const PAGE = 15
const MAX_TEXT = 640
const invalid = () => new HttpError(502, 'Slack did not return a readable thread within 512 KB.')

function failure(error: unknown) {
  switch (error) {
    case 'missing_scope':
    case 'not_allowed_token_type':
      return new HttpError(403, 'The Slack token needs history access to this type of conversation.')
    case 'invalid_auth':
    case 'token_revoked':
    case 'token_expired':
      return new HttpError(409, 'Update the Slack token in Connections.')
    case 'not_in_channel':
    case 'channel_not_found':
    case 'thread_not_found':
      return new HttpError(404, 'The Slack thread is missing or inaccessible to this connection.')
    case 'ratelimited':
      return new HttpError(429, 'Slack is rate limiting thread reads. Try again later.')
    default:
      return invalid()
  }
}

function message(item: unknown, channel: string, parent: string, token: string) {
  if (!isRecord(item) || !isSlackTs(item.ts) || (item.channel !== undefined && item.channel !== channel)) {
    throw invalid()
  }
  if (item.ts !== parent && item.thread_ts !== parent) {
    throw invalid()
  }
  const who = item.user ?? item.bot_id
  const author = typeof who === 'string' && /^[A-Z0-9]{1,32}$/.test(who) ? who : null
  const text = typeof item.text === 'string' ? withoutHidden(item.text).text.replaceAll(token, '[redacted]') : ''
  return { ts: item.ts, author, text: clip(text, MAX_TEXT), truncated: text.length > MAX_TEXT }
}

function nextPage(meta: unknown) {
  return isRecord(meta) && typeof meta.next_cursor === 'string' && meta.next_cursor !== ''
}

/** Read one page only. Never return credentials, response headers, attachments or raw errors. */
export async function readSlackThread(channel: string, ts: string, token: string, fetcher: typeof fetch = fetch) {
  if (!isConversation(channel) || channel.length > 21 || !isSlackTs(ts)) {
    throw new HttpError(400, 'Use a Slack channel ID and a parent timestamp.')
  }
  const query = new URLSearchParams({ channel, ts, limit: String(PAGE) })
  const response = await fetcher(`https://slack.com/api/conversations.replies?${query.toString()}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new HttpError(502, 'Slack could not be reached.')
  })
  const body = await jsonOf(response, MAX_BYTES)
  if (response.status === 429) {
    throw failure('ratelimited')
  }
  if (!response.ok || body.ok !== true) {
    throw failure(body.error)
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw invalid()
  }
  const messages = body.messages.slice(0, PAGE).map((item: unknown) => message(item, channel, ts, token))
  if (messages[0]?.ts !== ts) {
    throw invalid()
  }
  return {
    channel,
    ts,
    messages,
    more: body.has_more === true || body.messages.length > PAGE || nextPage(body.response_metadata),
  }
}
