import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Unfold } from './Unfold'

const field = <input aria-label="Name" />

describe('Unfold', () => {
  it('keeps closed content inert and hidden from assistive tech while it folds away', () => {
    const html = renderToStaticMarkup(
      <Unfold open={false} contentKey="ask" onFolded={() => undefined}>
        {field}
      </Unfold>,
    )
    expect(html).toContain('data-unfold="closed"')
    expect(html).toContain('inert=""')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('grid-rows-[0fr]')
  })

  it('opens without a cross-fade when nothing was shown before', () => {
    const html = renderToStaticMarkup(
      <Unfold open contentKey="ask" onFolded={() => undefined}>
        {field}
      </Unfold>,
    )
    expect(html).toContain('data-unfold="open"')
    expect(html).not.toContain('inert')
    expect(html).not.toContain('animate-in')
  })

  it('fades the content shown before out over the new, inert', () => {
    const html = renderToStaticMarkup(
      <Unfold open contentKey="start" ghost={<p>Old fields</p>} onFolded={() => undefined}>
        {field}
      </Unfold>,
    )
    expect(html).toContain('animate-in')
    expect(html).toMatch(/inert=""[^>]*animate-out[^>]*><p>Old fields<\/p>/)
  })
})
