import { isRecord } from '@seti/shared'
import { HttpError } from '../http.js'

/** What a provider's refusal most likely means, in Seti's fixed words; never the provider's text. */
export type ProviderHint = 'not-registered' | 'premium' | null

/**
 * A provider answered a read with a status Seti does not pass on as data, such as 403. The mod
 * gets that status as `answered` and a fixed `hint`, so it can say what to do, never the body.
 */
export class ProviderAnswered extends HttpError {
  readonly answered: number
  readonly hint: ProviderHint

  constructor(label: string, answered: number, hint: ProviderHint) {
    super(502, `${label} answered HTTP ${String(answered)}`)
    this.answered = answered
    this.hint = hint
  }
}

/** A refusal's words: the error message of a JSON body, else the body itself as plain text. */
function messageOf(body: string): string {
  let message: unknown
  try {
    const parsed: unknown = JSON.parse(body)
    const error = isRecord(parsed) ? parsed.error : null
    message = isRecord(error) ? error.message : error
  } catch {
    return body.slice(0, 300).toLowerCase()
  }
  return typeof message === 'string' ? message.slice(0, 300).toLowerCase() : ''
}

/**
 * A fixed hint from a refusal's message: an account the app does not list (Spotify documents
 * "the user may not be registered" with 403), or one without the paid plan the API asks for.
 */
export function hintOf(status: number, body: string): ProviderHint {
  if (status !== 403) {
    return null
  }
  const message = messageOf(body)
  if (/not (be )?registered/.test(message)) {
    return 'not-registered'
  }
  return message.includes('premium') ? 'premium' : null
}

/** How a read ended, as the mod's log and Seti's own log say it, with no text the provider sent. */
export function outcomeOf(e: HttpError): string {
  if (e instanceof ProviderAnswered) {
    const hint = e.hint === null ? '' : `, ${e.hint}`
    return `refused with ${String(e.status)} (answered ${String(e.answered)}${hint})`
  }
  return `refused with ${String(e.status)}`
}
