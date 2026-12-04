import { describe, expect, it } from 'vitest'
import { ownSources } from './own-fonts.js'

const ORIGIN = 'https://seti.example'

describe('font sources', () => {
  it('keeps the copy Seti serves and drops the CDN copy', () => {
    const sources =
      "url(https://seti.example/mod-assets/draw/fonts/Virgil.woff2) format('woff2'), " +
      "url(https://esm.sh/@excalidraw/excalidraw/dist/prod/fonts/Virgil.woff2) format('woff2')"
    expect(ownSources(sources, ORIGIN)).toBe(
      "url(https://seti.example/mod-assets/draw/fonts/Virgil.woff2) format('woff2')",
    )
  })

  it('keeps relative, quoted, data and local sources', () => {
    const sources = 'url("/fonts/a.woff2"), url(data:font/woff2;base64,AAAA), local(Arial)'
    expect(ownSources(sources, ORIGIN)).toBe(sources)
  })

  it('leaves a list with no source of its own as it was', () => {
    const sources = 'url(https://esm.sh/a.woff2)'
    expect(ownSources(sources, ORIGIN)).toBe(sources)
  })
})
