import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Leaving, LeavingList } from './Leaving'

const card = <button type="button">Allow</button>

describe('Leaving', () => {
  it('makes a leaving card inert and hidden from assistive tech, so it cannot be answered twice', () => {
    const html = renderToStaticMarkup(
      <Leaving state={{ leaving: true, entering: false, outcome: 'denied' }} onLeft={() => undefined}>
        {card}
      </Leaving>,
    )
    expect(html).toContain('inert=""')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('data-leaving=""')
    expect(html).toContain('data-outcome="denied"')
    expect(html).toContain('Denied')
  })

  it('leaves a listed card answerable, with no outcome over it', () => {
    const html = renderToStaticMarkup(
      <Leaving state={{ leaving: false, entering: false, outcome: null }} onLeft={() => undefined}>
        {card}
      </Leaving>,
    )
    expect(html).not.toContain('inert')
    expect(html).not.toContain('aria-hidden')
    expect(html).not.toContain('data-outcome')
    expect(html).not.toContain('animate-in')
  })

  it('draws the first list without the fade-in', () => {
    const html = renderToStaticMarkup(
      <LeavingList items={['a', 'b']} keyOf={(item) => item}>
        {(item) => <p>{item}</p>}
      </LeavingList>,
    )
    expect(html.match(/data-presence=""/g)).toHaveLength(2)
    expect(html).not.toContain('animate-in')
  })
})
