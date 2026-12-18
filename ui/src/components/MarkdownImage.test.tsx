import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Markdown } from '@/components/Markdown'
import { TooltipProvider } from '@/components/ui/tooltip'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

const render = (text: string, html = false) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <Markdown text={text} html={html} />
    </TooltipProvider>,
  )

/** The src of every img the markup holds. */
const sources = (markup: string) => [...markup.matchAll(/<img [^>]*src="([^"]*)"/g)].map((match) => match[1])

const chips = (markup: string) => [...markup.matchAll(/data-remote-image-chip="([^"]*)"/g)].map((match) => match[1])

beforeAll(() => {
  vi.stubGlobal('location', { href: 'https://seti.example/#agents/a1' })
})

afterAll(() => {
  vi.unstubAllGlobals()
})

describe('images in Markdown', () => {
  it('draws a remote image as a chip naming its host, with no img until the click', () => {
    const markup = render('The chart: ![latency](https://img.example.com/p.png?d=secret-words)')
    expect(sources(markup)).toEqual([])
    expect(chips(markup)).toEqual(['img.example.com'])
    expect(markup).toContain('aria-label="Load image from img.example.com"')
    expect(markup).toContain('<button type="button"')
    expect(markup).not.toContain('secret-words')
  })

  it("keeps Seti's own and data images loading", () => {
    const markup = render(`![own](/api/uploads/u1) ![same](https://seti.example/api/x.png) ![inline](${PNG})`)
    expect(sources(markup)).toEqual(['https://seti.example/api/uploads/u1', 'https://seti.example/api/x.png', PNG])
    expect(chips(markup)).toEqual([])
  })

  it('names the real host of a hostile address and loads none of them', () => {
    const markup = render(
      [
        '![a](https://seti.example@evil.example/a.png)',
        '![b](https://user:pass@evil.example:8443/b.png)',
        '![c](https://seti.example.evil.example/c.png)',
        '![d](https://\u0430pple.com/d.png)',
        '![e](//evil.example/e.png)',
        '![f](HTTPS://EVIL.EXAMPLE/F.PNG)',
        '![g](  https://evil.example/g.png  )',
        '![h](javascript:alert(1))',
      ].join('\n\n'),
    )
    expect(sources(markup)).toEqual([])
    expect(chips(markup)).toEqual([
      'evil.example',
      'evil.example',
      'seti.example.evil.example',
      'xn--pple-43d.com',
      'evil.example',
      'evil.example',
      'evil.example',
    ])
    expect(markup).not.toContain('javascript:')
  })

  it('closes raw HTML images and picture sources the same way', () => {
    const markup = render(
      '<img src="https://evil.example/a.png"><picture><source srcset="https://evil.example/b.png">' +
        '<img src="/api/uploads/u2"></picture>',
      true,
    )
    expect(sources(markup)).toEqual(['https://seti.example/api/uploads/u2'])
    expect(chips(markup)).toEqual(['evil.example'])
    expect(markup).not.toContain('srcset')
    expect(markup).not.toContain('b.png')
  })
})
