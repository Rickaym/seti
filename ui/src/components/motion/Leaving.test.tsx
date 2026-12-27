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

  it('fades an arriving item in on the calm ease, unless it grows into place instead', () => {
    const arriving = { leaving: false, entering: true, outcome: null }
    const faded = renderToStaticMarkup(
      <Leaving state={arriving} onLeft={() => undefined}>
        {card}
      </Leaving>,
    )
    expect(faded).toContain('animate-in')
    expect(faded).toContain('ease-calm')
    const grown = renderToStaticMarkup(
      <Leaving state={arriving} onLeft={() => undefined} grow>
        {card}
      </Leaving>,
    )
    expect(grown).not.toContain('animate-in')
  })

  it('draws each item as a list item inside a list', () => {
    const html = renderToStaticMarkup(
      <ul>
        <LeavingList items={['a']} keyOf={(item) => item} as="li">
          {(item) => <p>{item}</p>}
        </LeavingList>
      </ul>,
    )
    expect(html).toMatch(/^<ul><li data-presence=""/)
  })
})
