import { isRecord, type MailThreadingDetail, type MailThreadingReason } from '@seti/shared'
import type { Fetch } from '../mcp-oauth.js'

const TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo'
const PROFILE_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/profile'
const CALL_MS = 15_000
const MAX_BODY = 64 * 1024
const MAX_SCOPES = 40
const SCOPE_NAME = /^[\w.:/-]{1,120}$/
const SCOPE_PREFIX = 'https://www.googleapis.com/auth/'
const FULL = 'mail.google.com'

/** The scopes Google's reference accepts for messages.send, messages.get and sendAs.list. */
const SEND = new Set([FULL, 'gmail.send', 'gmail.compose', 'gmail.modify'])
const READ = new Set([FULL, 'gmail.modify', 'gmail.readonly'])
const SETTINGS = new Set([FULL, 'gmail.modify', 'gmail.readonly', 'gmail.settings.basic'])

/** Google's error reasons Seti tells apart; any other refusal reads as a refused token. */
const ERROR_REASONS: Record<string, MailThreadingReason> = {
  SERVICE_DISABLED: 'api_disabled',
  accessNotConfigured: 'api_disabled',
  ACCESS_TOKEN_SCOPE_INSUFFICIENT: 'scope_missing',
  insufficientPermissions: 'scope_missing',
}

/** What a check keeps of Google's answers: never the token, an address or a body. */
export type GmailProbe = Omit<MailThreadingDetail, 'checked_at'>

type Json = Record<string, unknown>

/** A probe that never reached the Gmail API, for the reason given. */
export const unreached = (reason: MailThreadingReason): GmailProbe => ({
  reason,
  scopes: [],
  send: false,
  read: false,
  settings: false,
  profile: null,
})

function shortScope(scope: string): string {
  const bare = scope.startsWith(SCOPE_PREFIX) ? scope.slice(SCOPE_PREFIX.length) : scope.replace(/^https:\/\//, '')
  return bare.endsWith('/') ? bare.slice(0, -1) : bare
}

const scopeNames = (scope: string) =>
  [...new Set(scope.split(' ').map(shortScope))].filter((name) => SCOPE_NAME.test(name)).slice(0, MAX_SCOPES)

const statusClass = (status: number) => {
  if (status < 300) {
    return '2xx'
  }
  return status < 500 ? '4xx' : '5xx'
}

/** The answer's JSON, read only to sort it and then dropped; {} when it is not small JSON. */
async function jsonOf(res: Response): Promise<Json> {
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BODY) {
    await res.body?.cancel()
    return {}
  }
  const text = await res.text()
  try {
    const parsed: unknown = text.length > MAX_BODY ? null : JSON.parse(text)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** The first reason in a Google error that Seti tells apart, from ErrorInfo or the older list. */
function errorReason(body: Json): MailThreadingReason | null {
  const error = isRecord(body.error) ? body.error : {}
  const items = [error.details, error.errors].flatMap((list) => (Array.isArray(list) ? (list as unknown[]) : []))
  for (const item of items) {
    const reason = isRecord(item) && typeof item.reason === 'string' ? ERROR_REASONS[item.reason] : undefined
    if (reason !== undefined) {
      return reason
    }
  }
  return null
}

/** Asks Google which scopes the access token carries, sending it in the body, never the URL. */
async function tokenScopes(token: string, fetcher: Fetch): Promise<{ status: number; scopes: string[] }> {
  const res = await fetcher(TOKENINFO_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ access_token: token }).toString(),
    signal: AbortSignal.timeout(CALL_MS),
    redirect: 'error',
  })
  if (!res.ok) {
    await res.body?.cancel()
    return { status: res.status, scopes: [] }
  }
  const body = await jsonOf(res)
  return { status: res.status, scopes: typeof body.scope === 'string' ? scopeNames(body.scope) : [] }
}

/** Calls the Gmail API's profile with the token and keeps only its status and error reason. */
async function profile(token: string, fetcher: Fetch): Promise<{ status: number; why: MailThreadingReason | null }> {
  const res = await fetcher(PROFILE_URL, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(CALL_MS),
    redirect: 'error',
  })
  if (res.ok) {
    await res.body?.cancel()
    return { status: res.status, why: null }
  }
  return { status: res.status, why: errorReason(await jsonOf(res)) }
}

interface Answers {
  info: number
  profile: number
  why: MailThreadingReason | null
  covered: boolean
}

function reasonOf({ info, profile: status, why, covered }: Answers): MailThreadingReason | null {
  if (why !== null) {
    return why
  }
  if (status === 401 || status === 403 || (info >= 400 && info < 500)) {
    return 'token_refused'
  }
  if (status >= 300 || info >= 300) {
    return 'google_error'
  }
  return covered ? null : 'scope_missing'
}

/**
 * Whether an access token from the Gmail MCP sign-in works on the Gmail REST API: its scope names
 * from Google's tokeninfo, then the profile call. Sends no mail and changes nothing at Google.
 */
export async function probeGmailToken(token: string, fetcher: Fetch = fetch): Promise<GmailProbe> {
  try {
    const info = await tokenScopes(token, fetcher)
    const answer = await profile(token, fetcher)
    const has = (wanted: ReadonlySet<string>) => info.scopes.some((scope) => wanted.has(scope))
    const [send, read, settings] = [has(SEND), has(READ), has(SETTINGS)]
    const answers = { info: info.status, profile: answer.status, why: answer.why, covered: send && read }
    return { reason: reasonOf(answers), scopes: info.scopes, send, read, settings, profile: statusClass(answer.status) }
  } catch {
    return unreached('network')
  }
}
