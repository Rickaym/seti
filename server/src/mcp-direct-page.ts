import { escapeHtml } from './share-markdown.js'

/** The page's own policy: no script, no frames, nothing loaded from anywhere. */
export const CALLBACK_PAGE_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

const STYLE = `:root { color-scheme: light dark; --bg: #f8fafc; --fg: #0f172a; --muted: #475569; --line: #e2e8f0; }
@media (prefers-color-scheme: dark) { :root { --bg: #0b1120; --fg: #e2e8f0; --muted: #94a3b8; --line: #1e293b; } }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: var(--bg); color: var(--fg);
  font: 15px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
main { max-width: 26rem; margin: 16px; padding: 24px; border: 1px solid var(--line); }
h1 { font-size: 17px; margin: 0 0 12px; }
p { margin: 0 0 16px; color: var(--muted); }
a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 16px; border: 1px solid var(--line);
  color: var(--fg); text-decoration: none; }`

export interface CallbackPage {
  title: string
  message: string
  /** The Seti page to go back to; a successful sign-in goes there on its own after a moment. */
  returnTo: string
  ok: boolean
}

/** A plain page of Seti's own that says how a sign-in ended. */
export function callbackPage(page: CallbackPage): string {
  const back = escapeHtml(page.returnTo)
  const refresh = page.ok ? `<meta http-equiv="refresh" content="3;url=${back}">` : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${refresh}
<title>${escapeHtml(page.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${escapeHtml(page.title)}</h1>
<p>${escapeHtml(page.message)}</p>
<a href="${back}">Back to Seti</a>
</main>
</body>
</html>
`
}

/** Moves the browser on to `next`, a path on this same address, with no script. */
export function hopPage(next: string): string {
  const to = escapeHtml(next)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url=${to}">
<title>Finishing the sign-in</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Finishing the sign-in</h1>
<p>Seti is taking the sign-in back.</p>
<a href="${to}">Continue</a>
</main>
</body>
</html>
`
}
