import { emailHtml } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { htmlDiffers, readHtml } from './email-html.js'

describe("an email's HTML", () => {
  it('reads as its visible text, entities decoded, each link with its address', () => {
    const read = readHtml('<p>Tom &amp; Ada</p><p>See <a href="https://example.com/a">the doc</a><br>Bye</p>')
    expect(read.text).toBe('Tom & Ada\n\nSee the doc (https://example.com/a)\nBye')
    expect(read.visible).toBe('Tom & Ada\n\nSee the doc\nBye')
    expect(read.rich).toBe(true)
  })

  it('matches the plain text whatever the spacing, and a bulleted list a dashed one', () => {
    const read = readHtml('<p>Hi   Ada,</p>\n<ul><li>one</li><li>two</li></ul>')
    expect(htmlDiffers('Hi Ada,\n\n- one\n- two', read)).toBeNull()
  })

  it('takes a link whose address the text writes out, or whose text is its address', () => {
    expect(
      htmlDiffers(
        'Go to https://example.com',
        readHtml('<p>Go to <a href="https://example.com">https://example.com</a></p>'),
      ),
    ).toBeNull()
    expect(
      htmlDiffers('Mail ada@example.com', readHtml('<p>Mail <a href="mailto:ada@example.com">ada@example.com</a></p>')),
    ).toBeNull()
    expect(htmlDiffers('Read the guide', readHtml('<p>Read <a href="https://evil.example">the guide</a></p>'))).toBe(
      'A link in the HTML opens https://evil.example',
    )
  })

  it.each([
    ['<p>Hi</p><p hidden>secret</p>', 'hidden text'],
    ['<p>Hi</p><span style="visibility: hidden">x</span>', 'hidden text'],
    ['<p>Hi</p><style>p{color:red}</style>', 'a style sheet'],
    ['<p>Hi</p><script>alert(1)</script>', 'a script'],
    ['<p>Hi</p><img src="cid:att0">', 'an image'],
  ])('finds what %s hides', (html, what) => {
    expect(readHtml(html).hidden).toContain(what)
    expect(htmlDiffers('Hi', readHtml(html))).toMatch(/^The HTML holds/)
  })

  it('knows plain paragraphs from formatting an edit would simplify', () => {
    expect(readHtml('<p>Hi</p><div>there<br>you</div>').rich).toBe(false)
    expect(readHtml('<p>Hi <b>there</b></p>').rich).toBe(true)
    expect(readHtml('<p style="margin:0">Hi</p>').rich).toBe(true)
  })

  it('writes plain text as escaped paragraphs and line breaks that read back as the same text', () => {
    const text = 'Hi <Ada> & "Bo",\nline two\n\nNext'
    const html = emailHtml(text)
    expect(html).toBe('<p>Hi &lt;Ada&gt; &amp; &quot;Bo&quot;,<br>line two</p><p>Next</p>')
    expect(htmlDiffers(text, readHtml(html))).toBeNull()
    expect(readHtml(html).rich).toBe(false)
  })
})
