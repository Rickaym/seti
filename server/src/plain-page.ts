import { escapeHtml } from './share-markdown.js'

/**
 * Seti's Calm look for a page the server renders alone: warm surfaces in light and dark, a
 * rounded card and button, system fonts, since these pages load nothing and run no script.
 */
const PLAIN_STYLE = `:root{color-scheme:light dark;--bg:oklch(0.985 0.004 85);--card:oklch(1 0 0);\
--fg:oklch(0.25 0.012 70);--muted:oklch(0.5 0.012 70);--line:oklch(0.9 0.008 80);\
--button:oklch(0.25 0.012 70);--button-fg:oklch(0.985 0.004 85)}
@media (prefers-color-scheme:dark){:root{--bg:oklch(0.205 0.005 70);--card:oklch(0.245 0.006 70);\
--fg:oklch(0.93 0.008 80);--muted:oklch(0.71 0.01 75);--line:oklch(0.3 0.006 70);\
--button:oklch(0.93 0.008 80);--button-fg:oklch(0.205 0.005 70)}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:32px 16px;\
background:var(--bg);color:var(--fg);-webkit-font-smoothing:antialiased;\
font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.page{width:100%;max-width:28rem;display:grid;gap:20px}
.mark{margin:0;text-align:center;font-size:13px;font-weight:600;letter-spacing:.32em;color:var(--muted)}
.card{padding:28px 24px;border:1px solid var(--line);border-radius:16px;background:var(--card)}
h1{margin:0 0 10px;font:600 22px/1.3 ui-serif,Georgia,"Times New Roman",serif}
p{margin:0 0 12px;color:var(--muted)}
.card p:last-child{margin-bottom:0}
.button{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin-top:12px;\
padding:0 20px;border-radius:12px;background:var(--button);color:var(--button-fg);font-weight:500;\
text-decoration:none}
.button:focus-visible{outline:2px solid var(--fg);outline-offset:3px}
@media (max-width:30rem){.card{padding:24px 20px}.button{width:100%}}`

export interface PlainPage {
  title: string
  /** The card's paragraphs, Seti's own words; each is escaped. */
  lines: readonly string[]
  /** A same-site link under the text, such as Back to Seti. */
  link?: { href: string; label: string }
  /** Moves the browser to `link.href` after this many seconds, with no script. */
  refreshAfter?: number
}

/** A page of Seti's own in its Calm look: the wordmark, then one rounded card. */
export function plainPage(page: PlainPage): string {
  const href = page.link === undefined ? null : escapeHtml(page.link.href)
  const refresh =
    href === null || page.refreshAfter === undefined
      ? ''
      : `<meta http-equiv="refresh" content="${String(page.refreshAfter)};url=${href}">\n`
  const lines = page.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n')
  const link =
    page.link === undefined || href === null
      ? ''
      : `\n<a class="button" href="${href}">${escapeHtml(page.link.label)}</a>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${refresh}<title>${escapeHtml(page.title)}</title>
<style>${PLAIN_STYLE}</style>
</head>
<body>
<div class="page">
<p class="mark">SETI</p>
<main class="card">
<h1>${escapeHtml(page.title)}</h1>
${lines}${link}
</main>
</div>
</body>
</html>
`
}
