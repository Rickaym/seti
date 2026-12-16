import { describe, expect, it } from 'vitest'
import { callbackPage, hopPage } from './mcp-direct-page.js'
import { PAIR_PAGE } from './pair-page.js'
import { plainPage } from './plain-page.js'

const PAGES = {
  'sign-in done': callbackPage({
    title: 'Signed in to Mail',
    message: 'Seti holds the sign-in.',
    returnTo: '/#settings/mcp',
    ok: true,
  }),
  'sign-in failed': callbackPage({
    title: 'Sign-in failed',
    message: 'This sign-in has expired.',
    returnTo: '/',
    ok: false,
  }),
  hop: hopPage('/api/mcp/auth/callback?result=abc'),
  pair: PAIR_PAGE,
}

describe("Seti's own standalone pages", () => {
  it.each(Object.entries(PAGES))('%s carries no script and loads nothing from elsewhere', (_name, html) => {
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/\bon[a-z]+=/i)
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).not.toMatch(/<(link|img|iframe|object|embed)\b/i)
    expect(html).not.toMatch(/url\(/)
  })

  it.each(Object.entries(PAGES))('%s shows the wordmark and one rounded card', (_name, html) => {
    expect(html).toContain('<p class="mark">SETI</p>')
    expect(html).toContain('<main class="card">')
    expect(html).toMatch(/\.card\{[^}]*border-radius:16px/)
    expect(html).toMatch(/@media \(prefers-color-scheme:dark\)/)
  })

  it('links back to Seti from a sign-in, and moves on by itself only after a success', () => {
    expect(PAGES['sign-in done']).toContain('<a class="button" href="/#settings/mcp">Back to Seti</a>')
    expect(PAGES['sign-in done']).toContain('<meta http-equiv="refresh" content="3;url=/#settings/mcp">')
    expect(PAGES['sign-in failed']).toContain('<a class="button" href="/">Back to Seti</a>')
    expect(PAGES['sign-in failed']).not.toContain('http-equiv="refresh"')
    expect(PAGES.hop).toContain('content="0;url=/api/mcp/auth/callback?result=abc"')
    expect(PAGES.pair).not.toContain('class="button"')
  })

  it('escapes every piece of text it is given', () => {
    const html = plainPage({ title: '<b>x</b>', lines: ['"quoted" & <i>'], link: { href: '/"x"', label: '<y>' } })
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).toContain('&quot;quoted&quot; &amp; &lt;i&gt;')
    expect(html).toContain('href="/&quot;x&quot;"')
    expect(html).not.toContain('<b>x</b>')
  })
})
