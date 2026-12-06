import type { OutgoingHttpHeaders } from 'node:http'
import type { Applied } from './egress-rules.js'

/** The response header in which the proxy tells the agent what it put on the request. */
export const NOTE_HEADER = 'x-seti-proxy'

const REFUSED = new Set([401, 403])
const NOT_PRINTABLE = /[^\x20-\x7e]/g

/** What the proxy put on one request, by name only. */
export interface Sent {
  applied: readonly Applied[]
  swapped: readonly string[]
}

/**
 * One sentence on what Seti's proxy put on a request, for its answer: the headers it set in place
 * of the agent's own, or, when the host refused it, the connections whose values it swapped in.
 */
function proxyNote(sent: Sent, status: number): string | null {
  const refused = REFUSED.has(status)
  if (sent.applied.length > 0) {
    const set = sent.applied.map(({ rule }) => `${rule.header} from ${rule.source}`).join(' and ')
    const tail = refused ? '; the host refused it, so tell the user instead of retrying' : ''
    return `Seti's proxy set ${set}, in place of any you sent${tail}.`.replace(NOT_PRINTABLE, '?')
  }
  if (!refused || sent.swapped.length === 0) {
    return null
  }
  return (
    `Seti's proxy swapped in the value of ${sent.swapped.join(', ')} and the host refused it: the value ` +
    'is wrong, expired or lacks access, and only the user can replace it in Settings, Connections.'
  ).replace(NOT_PRINTABLE, '?')
}

/** The answer's headers with the proxy's note on the request, when it has one. */
export function withNote(headers: OutgoingHttpHeaders, sent: Sent | undefined, status: number): OutgoingHttpHeaders {
  const note = sent === undefined ? null : proxyNote(sent, status)
  return note === null ? headers : { ...headers, [NOTE_HEADER]: note }
}
