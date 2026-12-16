import { plainPage } from './plain-page.js'

/** The page's own policy: no script, no frames, nothing loaded from anywhere. */
export const CALLBACK_PAGE_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

export interface CallbackPage {
  title: string
  message: string
  /** The Seti page to go back to; a successful sign-in goes there on its own after a moment. */
  returnTo: string
  ok: boolean
}

/** A page of Seti's own that says how a sign-in ended, with the way back to Seti. */
export function callbackPage(page: CallbackPage): string {
  return plainPage({
    title: page.title,
    lines: [page.message],
    link: { href: page.returnTo, label: 'Back to Seti' },
    ...(page.ok ? { refreshAfter: 3 } : {}),
  })
}

/** Moves the browser on to `next`, a path on this same address, with no script. */
export function hopPage(next: string): string {
  return plainPage({
    title: 'Finishing the sign-in',
    lines: ['Seti is taking the sign-in back.'],
    link: { href: next, label: 'Continue' },
    refreshAfter: 0,
  })
}
