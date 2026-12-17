const URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s"'<>]+/gi

/** What Claude Code writes in an error where it hid a URL itself. */
const HIDDEN_URL = '[url]'

/** Punctuation that ends a sentence after a URL rather than belonging to it. */
const TRAILING = '.,;:!?)'

/** Scheme and host (with any port) only: never the path, query, fragment or credentials. */
export function urlHost(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || !URL.canParse(raw)) {
    return null
  }
  const url = new URL(raw)
  return url.host === '' ? null : `${url.protocol}//${url.host}`
}

/** A matched URL's scheme and host, keeping the punctuation the sentence put after it. */
function shown(match: string): string {
  let end = match.length
  while (end > 0 && TRAILING.includes(match.charAt(end - 1))) {
    end -= 1
  }
  return `${urlHost(match.slice(0, end)) ?? HIDDEN_URL}${match.slice(end)}`
}

/** Error text with each URL cut to its scheme and host, since paths and queries can hold secrets. */
export const scrubUrls = (text: string) => text.replace(URL_PATTERN, shown)

/** The scrubbed text; where a URL stayed hidden, it names the host the server is configured at. */
export function withServerHost(text: string, server: string, host: string | null): string {
  const scrubbed = scrubUrls(text)
  return host === null || !scrubbed.includes(HIDDEN_URL) ? scrubbed : `${scrubbed} (${server} is at ${host})`
}
