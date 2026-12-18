import { describe, expect, it } from 'vitest'
import { imageOrigin, relativeAsset } from './markdown-images'

describe('relativeAsset', () => {
  it('resolves against the folder of the Markdown file', () => {
    expect(relativeAsset('reports/drill.md', 'charts/latency.png')).toBe('reports/charts/latency.png')
    expect(relativeAsset('reports/drill.md', './a.png')).toBe('reports/a.png')
    expect(relativeAsset('reports/drill.md', '../img/a.png')).toBe('img/a.png')
    expect(relativeAsset('drill.md', 'a%20b.png?raw=1#x')).toBe('a b.png')
  })

  it('leaves absolute, remote, data and escaping links alone', () => {
    expect(relativeAsset('a/b.md', 'https://example.com/x.png')).toBeNull()
    expect(relativeAsset('a/b.md', 'data:image/png;base64,AAAA')).toBeNull()
    expect(relativeAsset('a/b.md', '/home/x.png')).toBeNull()
    expect(relativeAsset('a/b.md', '../../x.png')).toBeNull()
    expect(relativeAsset('a/b.md', '%E0%A4%A')).toBeNull()
  })
})

describe('imageOrigin', () => {
  const PAGE = 'https://seti.example/#agents/a1'

  it("loads Seti's own images, data images and this page's blobs", () => {
    expect(imageOrigin('/api/files/raw?path=a.png', PAGE)).toEqual({
      kind: 'own',
      src: 'https://seti.example/api/files/raw?path=a.png',
    })
    expect(imageOrigin('https://seti.example/api/uploads/u1', PAGE)).toMatchObject({ kind: 'own' })
    expect(imageOrigin('data:image/png;base64,iVBORw0KGgo=', PAGE)).toEqual({
      kind: 'own',
      src: 'data:image/png;base64,iVBORw0KGgo=',
    })
    expect(imageOrigin('blob:https://seti.example/5e1c', PAGE)).toMatchObject({ kind: 'own' })
  })

  it('names the real host of an image elsewhere, however its address is written', () => {
    const host = (src: string) => {
      const origin = imageOrigin(src, PAGE)
      return origin.kind === 'remote' ? origin.host : origin.kind
    }
    expect(host('https://img.example.com/p.png?d=secret')).toBe('img.example.com')
    expect(host('https://seti.example@evil.example/p.png')).toBe('evil.example')
    expect(host('https://user:pass@evil.example:8443/p.png')).toBe('evil.example')
    expect(host('https://seti.example.evil.example/p.png')).toBe('seti.example.evil.example')
    expect(host('https://\u0430pple.com/p.png')).toBe('xn--pple-43d.com')
    expect(host('//evil.example/p.png')).toBe('evil.example')
    expect(host('HTTPS://EVIL.EXAMPLE/P.PNG')).toBe('evil.example')
    expect(host(' \thttps://evil.example/p.png \n')).toBe('evil.example')
    expect(host('https://evil.exa\tmple/p.png')).toBe('evil.example')
    expect(host('http://seti.example/p.png')).toBe('seti.example')
    expect(host('blob:https://evil.example/5e1c')).toBe('none')
  })

  it('loads nothing for a source that is no image address', () => {
    for (const src of ['', '   ', 'javascript:alert(1)', 'data:text/html;base64,PGI+', 'data:image/svg+xml,<svg/>']) {
      expect(imageOrigin(src, PAGE)).toEqual({ kind: 'none' })
    }
  })
})
