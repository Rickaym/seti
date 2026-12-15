import { MOD_TEST_UPSTREAM } from '../config.js'
import { errorText } from '../error-text.js'
import { HttpError } from '../http.js'
import { createPollFetch, redactValues, type PollResponse } from '../pollers/fetch.js'
import { MCP_READ_LIMITS } from './mcp-tools.js'
import { modLookup } from './ops/net.js'

/** One request Seti sends for a mod's sign-in: to one https host, following no redirect. */
export interface OauthRequest {
  url: URL
  method: 'GET' | 'POST'
  /** A form body, for the token endpoint. */
  form?: URLSearchParams
  /** The access token a GET carries, filled in by the fetch so no header the mod gives exists. */
  bearer?: string
  /** Every value the request carries that must not come back in an answer or an error. */
  secrets: readonly string[]
  /** What the provider is called in Seti's own words. */
  label: string
  /**
   * The token endpoint's answer is read on the server alone, so it is not redacted: a provider
   * may repeat the refresh token it was sent, which must be kept as it is.
   */
  keepAnswer?: boolean
}

const FORM_MAX_BYTES = 16 * 1024

const isTimeout = (text: string) => /did not answer within|aborted|TimeoutError|timed? ?out/i.test(text)

/** The one deadline a read or a sign-in step has, renewals and retries included. */
export const oauthDeadline = () => AbortSignal.timeout(MCP_READ_LIMITS.timeoutMs)

/** A failed request in Seti's words: a status and a line naming the provider, never a value. */
function refusalOf(request: OauthRequest, e: unknown): HttpError {
  const text = redactValues(errorText(e), [
    ...request.secrets,
    ...(request.bearer === undefined ? [] : [request.bearer]),
  ])
  if (text.includes(' is over ')) {
    return new HttpError(413, `The answer of ${request.label} is over the mod read limit`)
  }
  if (isTimeout(text)) {
    return new HttpError(
      504,
      `${request.label} did not answer within ${String(MCP_READ_LIMITS.timeoutMs / 1000)} seconds`,
    )
  }
  return new HttpError(502, `Seti could not reach ${request.label}`)
}

/**
 * Sends one request on the poller's fetch: public addresses only, https only, Seti's own names
 * refused and no redirect followed. The answer has every secret cut out.
 */
export async function sendOauth(request: OauthRequest, signal: AbortSignal): Promise<PollResponse> {
  const named = new Map(request.secrets.map((value, i) => [`s${String(i)}`, value]))
  if (request.bearer !== undefined) {
    named.set('bearer', request.bearer)
  }
  const fetcher = createPollFetch({
    lookup: modLookup,
    allowed: [`${request.url.hostname}:443`],
    secrets: named,
    responseMaxBytes: MCP_READ_LIMITS.resultBytes,
    runResponseMaxBytes: MCP_READ_LIMITS.resultBytes,
    requestBodyMaxBytes: FORM_MAX_BYTES,
    timeoutMs: MCP_READ_LIMITS.timeoutMs,
    httpsOnly: true,
    noRedirects: true,
    keepAnswer: request.keepAnswer === true,
    testUpstream:
      MOD_TEST_UPSTREAM === null ? null : { matches: (host) => host.endsWith('.test'), port: MOD_TEST_UPSTREAM },
  })
  const form = request.form === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded' }
  const init = {
    method: request.method,
    headers: { accept: 'application/json', ...form },
    ...(request.form === undefined ? {} : { body: request.form.toString() }),
    ...(request.bearer === undefined ? {} : { secretHeaders: { authorization: 'Bearer {{bearer}}' } }),
  }
  try {
    return await fetcher({ url: request.url.href, init }, signal)
  } catch (e) {
    throw refusalOf(request, e)
  }
}

/** A response header's first value, or null. */
export const headerOf = (response: PollResponse, name: string): string | null =>
  response.headers.find(([key]) => key.toLowerCase() === name)?.[1] ?? null
