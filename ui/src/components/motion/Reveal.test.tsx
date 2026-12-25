import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Reveal } from './Reveal'

describe('Reveal', () => {
  it('puts nothing in the page while closed', () => {
    expect(renderToStaticMarkup(<Reveal open={false}>Report</Reveal>)).toBe('')
  })

  it('draws content that starts open at once, with its own props', () => {
    const html = renderToStaticMarkup(
      <Reveal open id="details" className="px-2">
        Report
      </Reveal>,
    )
    expect(html).toBe('<div id="details" class="px-2">Report</div>')
  })
})
