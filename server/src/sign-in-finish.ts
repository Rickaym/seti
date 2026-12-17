import { returnPath, SIGNED_IN_PARAM } from '@seti/shared'
import type { Context } from 'hono'
import { CALLBACK_PAGE_CSP, callbackPage, type CallbackPage } from './mcp-direct-page.js'
import { createSignInResults, type SignInResult } from './mcp-direct-state.js'

/** A finished sign-in's result waits this long for the Seti page it returns to. */
const DONE_TTL_MS = 2 * 60_000

/** The title of every page that says a sign-in did not finish. */
export const SIGN_IN_FAILED = 'Sign-in not finished'

const failures = createSignInResults()
const finished = createSignInResults(DONE_TTL_MS)

/** A sign-in callback's page of Seti's own: no script, no referrer, never cached. */
export function callbackResponse(c: Context, status: 200 | 403 | 404 | 429, page: CallbackPage): Response {
  c.header('Content-Security-Policy', CALLBACK_PAGE_CSP)
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Cache-Control', 'no-store')
  return c.html(callbackPage(page), status)
}

/** A refused callback's page, with the way back to Seti's start page. */
export const refusal = (message: string): CallbackPage => ({ title: SIGN_IN_FAILED, message, returnTo: '/' })

const ORIGIN = 'https://seti.invalid'

/** The path as the router reads it, or null when it does not decode or hides its first segment. */
function routedPath(url: URL): string | null {
  if ((url.pathname.split('/')[1] ?? '').includes('%')) {
    return null
  }
  try {
    return decodeURIComponent(url.pathname)
  } catch {
    return null
  }
}

/** Whether a resolved return path is one of Seti's pages on the same origin, never the API. */
function isSetiPage(url: URL): boolean {
  const path = url.origin === ORIGIN ? routedPath(url) : null
  return path !== null && !/^\/[/\\]/.test(path) && path !== '/api' && !path.startsWith('/api/')
}

/**
 * The Seti page a sign-in goes back to, as a path on the callback's own origin: the page it
 * started from when that is one of Seti's pages, else `/`. Never another site, never the API.
 */
export function returnAddress(returnTo: string, resultId: string | null): string {
  const parsed = returnPath.safeParse(returnTo).success ? new URL(returnTo, ORIGIN) : null
  const page = parsed !== null && isSetiPage(parsed) ? parsed : new URL('/', ORIGIN)
  page.searchParams.delete(SIGNED_IN_PARAM)
  if (resultId !== null) {
    page.searchParams.set(SIGNED_IN_PARAM, resultId)
  }
  return `${page.pathname}${page.search}${page.hash}`
}

/** How a spent callback ended. */
export interface Finished extends SignInResult {
  ok: boolean
}

/**
 * Answers a spent callback with a redirect, so the code leaves the address bar: a success goes
 * straight back to the Seti page it started from, carrying an id its own browser reads once for
 * the notice; a failure goes to a page of Seti's own on the callback path that says why.
 */
export function finishedResponse(c: Context, callbackPath: string, result: Finished): Response {
  const { ok, ...kept } = result
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Cache-Control', 'no-store')
  if (ok) {
    return c.redirect(returnAddress(kept.returnTo, finished.put(kept)), 303)
  }
  return c.redirect(`${callbackPath}?result=${failures.put(kept)}`, 303)
}

/** The failure page a callback's `result` id names, for the browser that finished it only. */
export function failureShown(c: Context, resultId: string, owner: string, expired: string): Response {
  const shown = failures.read(resultId, owner)
  if (shown === null) {
    return callbackResponse(c, 404, refusal(expired))
  }
  return callbackResponse(c, 200, {
    title: shown.title,
    message: shown.message ?? SIGN_IN_FAILED,
    returnTo: returnAddress(shown.returnTo, null),
  })
}

/** A finished sign-in's notice, once, for the browser that finished it; null for anything else. */
export function takeSignInDone(resultId: string, owner: string): SignInResult | null {
  return finished.take(resultId, owner)
}
