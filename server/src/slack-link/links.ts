import { isConversation, isSlackTs, slackHost, slackPermalink } from '../sources/refs.js'

/** A Slack message link the user wrote: only its ids count, and its host is never fetched. */
export interface SlackLink {
  channel: string
  ts: string
  /** The thread the message replies in, from the link's `thread_ts`; null for none. */
  thread: string | null
  /** The link rebuilt from the ids alone. */
  url: string
}

/** How many links of one message Seti reads; later ones are left as the user wrote them. */
export const MAX_LINKS = 3

const CANDIDATE = /https?:\/\/[^\s<>()[\]"'`|]{1,2000}/gi
/** The longest conversation id Seti reads; Slack's are about eleven characters. */
const CHANNEL_MAX = 21

/** The link without punctuation that ends the sentence around it. */
function withoutTrailing(href: string): string {
  let end = href.length
  while (end > 0 && '.,;:!?*_~'.includes(href.charAt(end - 1))) {
    end--
  }
  return href.slice(0, end)
}

function linkOf(href: string): SlackLink | null {
  let url: URL
  try {
    url = new URL(withoutTrailing(href))
  } catch {
    return null
  }
  const host = slackHost(url.hostname)
  const [, archives, channel, message = ''] = url.pathname.split('/')
  const digits = /^p(\d{16})$/.exec(message)?.[1]
  if (
    host === null ||
    archives !== 'archives' ||
    !isConversation(channel) ||
    channel.length > CHANNEL_MAX ||
    digits === undefined
  ) {
    return null
  }
  const ts = `${digits.slice(0, 10)}.${digits.slice(10)}`
  const given = url.searchParams.get('thread_ts')
  const thread = isSlackTs(given) && given !== ts ? given : null
  return { channel, ts, thread, url: slackPermalink(host, channel, ts, thread ?? undefined) }
}

/** The Slack message links in a text, each message once, at most `MAX_LINKS` of them. */
export function slackLinksIn(text: string): SlackLink[] {
  const links: SlackLink[] = []
  for (const [match] of text.matchAll(CANDIDATE)) {
    const link = linkOf(match)
    if (link !== null && !links.some((one) => one.channel === link.channel && one.ts === link.ts)) {
      links.push(link)
    }
    if (links.length === MAX_LINKS) {
      break
    }
  }
  return links
}
