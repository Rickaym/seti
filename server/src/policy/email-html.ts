import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'

type Node = DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.Template['content']
type Element = DefaultTreeAdapterTypes.Element

/** One link of the HTML: the text its readers see and the address it opens. */
interface Link {
  text: string
  href: string
}

/** What an email's HTML shows its readers, and what it holds that its text cannot show. */
export interface HtmlRead {
  /** The visible text with each link written as "text (url)". */
  text: string
  /** The visible text alone, as the comparison with the plain body reads it. */
  visible: string
  links: Link[]
  /** What the HTML holds that no reader of the text sees: hidden text, images, scripts. */
  hidden: string[]
  /** Whether it formats beyond paragraphs and line breaks, which an edit would simplify. */
  rich: boolean
}

/** Elements whose content never shows as text, each with what it holds. */
const UNSEEN: Readonly<Record<string, string>> = {
  script: 'a script',
  style: 'a style sheet',
  head: 'a head',
  title: 'a title',
  template: 'a template',
  noscript: 'a no-script block',
  iframe: 'a frame',
  object: 'an embedded object',
  embed: 'an embedded object',
  svg: 'a drawing',
  form: 'a form',
  meta: 'a meta tag',
  link: 'a linked file',
  video: 'a video',
  audio: 'a sound',
}
/** Elements that end a line, and those that end a paragraph. */
const LINE = new Set(['br', 'li', 'tr', 'dt', 'dd'])
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'table', 'hr'])
/** The formatting an edit keeps: paragraphs, line breaks and plain wrappers. */
const PLAIN = new Set(['p', 'br', 'div', 'span'])

/** The number a style sets for a property, with its unit; null when it sets none. */
function styleValue(style: string, property: string): { n: number; unit: string } | null {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([\\d.]{1,12})([a-z%]{0,3})`, 'i').exec(style)
  const n = Number(match?.[1])
  return match === null || Number.isNaN(n) ? null : { n, unit: (match[2] ?? '').toLowerCase() }
}

/** The largest font size, by unit, that no one reads. */
const TINY: Readonly<Record<string, number>> = { '': 0, px: 4, pt: 3, em: 0.3, rem: 0.3, '%': 30 }

const tiny = (style: string) => {
  const size = styleValue(style, 'font-size')
  return size !== null && size.n <= (TINY[size.unit] ?? 0)
}

const WHITE = /(?:^|;)\s*color\s*:\s*(?:white|#fff\b|#ffffff|rgba?\(\s*255\s*,\s*255\s*,\s*255)/i

/** Styles that hide text from its readers or shrink it past reading. */
const HIDING: readonly [(style: string) => boolean, string][] = [
  [(style) => /display\s*:\s*none/i.test(style), 'hidden text'],
  [(style) => /visibility\s*:\s*hidden/i.test(style), 'hidden text'],
  [(style) => styleValue(style, 'opacity')?.n === 0, 'hidden text'],
  [(style) => styleValue(style, 'height')?.n === 0 || styleValue(style, 'max-height')?.n === 0, 'hidden text'],
  [tiny, 'tiny text'],
  [(style) => WHITE.test(style), 'white text'],
]

const attr = (element: Element, name: string) => element.attrs.find((one) => one.name === name)?.value ?? null

/** Why an element's content does not show, or null when it shows. */
function hiddenBy(element: Element): string | null {
  if (attr(element, 'hidden') !== null || attr(element, 'aria-hidden') === 'true') {
    return 'hidden text'
  }
  const style = attr(element, 'style') ?? ''
  return HIDING.find(([hides]) => hides(style))?.[1] ?? null
}

const isElement = (node: Node): node is Element => 'tagName' in node

const spaced = (text: string) => text.replace(/[ \t\r\n\f\u00a0]+/g, ' ')

class Reader {
  text = ''
  visible = ''
  links: Link[] = []
  hidden = new Set<string>()
  rich = false

  add(text: string, shown = text): void {
    this.text += text
    this.visible += shown
  }

  walk(nodes: readonly Node[]): void {
    for (const node of nodes) {
      if (node.nodeName === '#text' && 'value' in node) {
        this.add(spaced(node.value))
      } else if (isElement(node)) {
        this.element(node)
      }
    }
  }

  element(element: Element): void {
    const tag = element.tagName.toLowerCase()
    const unseen = UNSEEN[tag]
    if (unseen !== undefined) {
      this.hidden.add(unseen)
      return
    }
    const hidden = hiddenBy(element)
    if (hidden !== null) {
      this.hidden.add(hidden)
      return
    }
    this.note(element, tag)
    if (tag === 'img') {
      this.hidden.add(/^https?:/i.test(attr(element, 'src') ?? '') ? 'a remote image' : 'an image')
      return
    }
    if (tag === 'a') {
      this.link(element)
      return
    }
    this.walk(element.childNodes)
    if (LINE.has(tag)) {
      this.add('\n')
    } else if (BLOCK.has(tag)) {
      this.add('\n\n')
    }
  }

  note(element: Element, tag: string): void {
    const plainWrapper = PLAIN.has(tag) && element.attrs.every((one) => one.name === 'dir' || one.name === 'class')
    this.rich ||= !plainWrapper
  }

  link(element: Element): void {
    const inner = new Reader()
    inner.walk(element.childNodes)
    inner.hidden.forEach((one) => this.hidden.add(one))
    const text = inner.visible.trim()
    const href = (attr(element, 'href') ?? '').trim()
    this.links.push({ text, href })
    const shown = href === '' || sameAddress(text, href) ? text : `${text} (${href})`
    this.add(shown, inner.visible)
  }
}

/** Whether a link's text is its address, as `ada@example.com` is for `mailto:ada@example.com`. */
const sameAddress = (text: string, href: string) => text === href || `mailto:${text}` === href

const tidy = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** The HTML an email carries as its readers see it, with what it hides from the text. */
export function readHtml(html: string): HtmlRead {
  const reader = new Reader()
  reader.walk(parseFragment(html).childNodes)
  return {
    text: tidy(reader.text),
    visible: tidy(reader.visible),
    links: reader.links,
    hidden: [...reader.hidden],
    rich: reader.rich,
  }
}

/** Characters that hide text or turn its direction, which a comparison ignores. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u061c\ufeff\u00ad]/g

/** Text as the comparison reads it: one form of each letter, no hidden marks or list bullets. */
const normal = (text: string) =>
  text
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*\u2022]|\d{1,3}[.)])\s+/, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Whether the plain text shows a link's address: as its text, or written out in the body. */
const linkShown = (link: Link, body: string) => {
  const address = link.href.replace(/^mailto:/i, '')
  return link.href === '' || sameAddress(link.text, link.href) || normal(body).includes(normal(address))
}

/**
 * Why the HTML does not say what the plain text says, or null when they match: different words
 * once spacing is set aside, a link whose address the text does not show, or anything hidden.
 */
export function htmlDiffers(body: string, read: HtmlRead): string | null {
  if (read.hidden.length > 0) {
    return `The HTML holds ${read.hidden.join(', ')}`
  }
  if (normal(read.visible) !== normal(body)) {
    return 'The HTML says something other than the text'
  }
  const unshown = read.links.find((link) => !linkShown(link, body))
  return unshown === undefined ? null : `A link in the HTML opens ${unshown.href}`
}

const escaped = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Plain text as HTML paragraphs: a blank line starts one, a single break stays a `<br>`. */
export function htmlOf(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim() !== '')
    .map((paragraph) => `<p>${escaped(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('')
}
