import { describe, expect, it } from 'vitest'
import { inertHtml } from './sanitize.js'

describe('inertHtml', () => {
  it('keeps formatting, tables, links and remote images as the original had them', () => {
    const html =
      '<p style="color:red">Hi <b>there</b> <a href="https://example.org/a?b=1&amp;c=2">link</a></p>' +
      '<table border="1"><tr><td colspan="2">cell</td></tr></table>' +
      '<img src="https://img.example.org/logo.png" alt="logo" width="10">'
    expect(inertHtml(html)).toBe(
      '<p style="color:red">Hi <b>there</b> <a href="https://example.org/a?b=1&amp;c=2">link</a></p>' +
        '<table border="1"><tbody><tr><td colspan="2">cell</td></tr></tbody></table>' +
        '<img src="https://img.example.org/logo.png" alt="logo" width="10">',
    )
  })

  it('drops scripts, styles, heads, frames, forms controls and media with their content', () => {
    const html =
      '<html><head><title>T</title><style>p{}</style><meta http-equiv="refresh" content="0;url=x"></head>' +
      '<body><script>alert(1)</script><iframe src="https://example.org"></iframe>' +
      '<form action="https://example.org/steal"><input name="pw"><button>Go</button>kept</form>' +
      '<svg><script>alert(2)</script></svg><object data="x"></object><video src="v"></video>' +
      '<noscript>ns</noscript><template><p>t</p></template>text</body></html>'
    expect(inertHtml(html)).toBe('kepttext')
  })

  it('removes event handlers, ids and every attribute it does not know', () => {
    const html = '<div id="x" onclick="alert(1)" onmouseover="x()" data-x="1" class="gmail_quote" dir="ltr">a</div>'
    expect(inertHtml(html)).toBe('<div class="gmail_quote" dir="ltr">a</div>')
  })

  it('keeps only http, https, mailto and tel links', () => {
    const html =
      '<a href="javascript:alert(1)">a</a><a href=" java\tscript:alert(1)">b</a>' +
      '<a href="data:text/html,x">c</a><a href="vbscript:x">d</a><a href="mailto:ada@example.org">e</a>' +
      '<a href="tel:+100">f</a><a href="file:///etc/passwd">g</a>'
    expect(inertHtml(html)).toBe(
      '<a>a</a><a>b</a><a>c</a><a>d</a><a href="mailto:ada@example.org">e</a><a href="tel:+100">f</a><a>g</a>',
    )
  })

  it('drops images it cannot show safely and renames the original inline ones', () => {
    const html =
      '<img src="data:image/png;base64,AAAA"><img src="javascript:x"><img src="cid:unknown@x">' +
      '<img src="cid:logo@mail.example.org" alt="l"><img alt="no source">'
    expect(inertHtml(html, new Map([['logo@mail.example.org', 'seti-quoted-0']]))).toBe(
      '<img src="cid:seti-quoted-0" alt="l">',
    )
  })

  it('drops CSS that loads, runs or places anything', () => {
    const html =
      '<div style="color:blue;background:url(https://t.example.org/p.gif);width:expression(alert(1));' +
      'position:fixed;top:0;font-weight:bold;behavior:url(x.htc);background-image:u\\72l(x)">a</div>'
    expect(inertHtml(html)).toBe('<div style="color:blue;top:0;font-weight:bold">a</div>')
  })

  it('escapes text and attribute values so nothing can break out', () => {
    const html = '<p title="&quot;&gt;&lt;script&gt;">&lt;script&gt;alert(1)&lt;/script&gt;</p>'
    expect(inertHtml(html)).toBe('<p title="&quot;&gt;&lt;script&gt;">&lt;script&gt;alert(1)&lt;/script&gt;</p>')
  })

  it('unwraps unknown elements and drops comments, including conditional ones', () => {
    const html = '<custom-tag><o:p>x</o:p></custom-tag><!--[if mso]><p>mso</p><![endif]--><center>c</center>'
    expect(inertHtml(html)).toBe('x<center>c</center>')
  })
})
