import { html as spec, parse, type DefaultTreeAdapterTypes } from 'parse5'

type Node = DefaultTreeAdapterTypes.ChildNode
type Element = DefaultTreeAdapterTypes.Element

/** Elements a quote keeps as they are; any other element is unwrapped to its content. */
const KEPT = new Set(
  (
    'a abbr address b bdi bdo big blockquote br caption center cite code col colgroup dd del dfn div dl dt ' +
    'em figcaption figure font h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p pre q s samp small span ' +
    'strike strong sub sup table tbody td tfoot th thead tr tt u ul var wbr'
  ).split(' '),
)
/** Elements dropped with everything inside: scripts, styles, frames, forms' controls, media. */
const DROPPED = new Set(
  (
    'script style head title template noscript iframe frame frameset object embed applet svg math textarea ' +
    'select option optgroup button input link meta base audio video source track canvas param picture map ' +
    'area xml dialog portal'
  ).split(' '),
)
const VOID = new Set(['br', 'hr', 'img', 'col', 'wbr'])
/** Attributes that only shape how the quote looks. */
const LOOKS = new Set(
  (
    'style class dir lang align valign width height bgcolor color face size border cellpadding cellspacing ' +
    'colspan rowspan alt title start type nowrap span'
  ).split(' '),
)
const LINK = /^(?:https?:|mailto:|tel:)/i
const REMOTE_IMAGE = /^https?:/i
/** CSS that loads, runs or places something: remote fetches, old script hooks, overlays. */
const UNSAFE_CSS = /url\s*\(|expression\s*\(|javascript:|behaviou?r|binding|@import|\\|position\s*:/i

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (text: string) => escapeText(text).replace(/"/g, '&quot;')

const isElement = (node: Node): node is Element => 'tagName' in node

const safeStyle = (style: string) =>
  style
    .split(';')
    .map((rule) => rule.trim())
    .filter((rule) => rule !== '' && !UNSAFE_CSS.test(rule))
    .join(';')

/** An address with the whitespace and control characters browsers ignore taken out. */
const bareUrl = (value: string) => value.replace(/[\s\p{Cc}]/gu, '')

class Sanitiser {
  /** The original's `cid:` ids and the ids the reply attaches them under again. */
  private readonly images: ReadonlyMap<string, string>

  constructor(images: ReadonlyMap<string, string>) {
    this.images = images
  }

  nodes(nodes: readonly Node[]): string {
    return nodes.map((node) => this.node(node)).join('')
  }

  node(node: Node): string {
    if (node.nodeName === '#text' && 'value' in node) {
      return escapeText(node.value)
    }
    if (!isElement(node)) {
      return ''
    }
    const tag = node.tagName.toLowerCase()
    if (DROPPED.has(tag) || node.namespaceURI !== spec.NS.HTML) {
      return ''
    }
    if (!KEPT.has(tag)) {
      return this.nodes(node.childNodes)
    }
    const attrs = this.attrs(node, tag)
    if (attrs === null) {
      return ''
    }
    const open = `<${tag}${attrs}>`
    return VOID.has(tag) ? open : `${open}${this.nodes(node.childNodes)}</${tag}>`
  }

  /** The attributes the quote keeps; null when the element must go, as an image it cannot show. */
  attrs(element: Element, tag: string): string | null {
    const kept: string[] = []
    for (const { name, value } of element.attrs) {
      const safe = this.attr(tag, name.toLowerCase(), value)
      if (safe !== null) {
        kept.push(` ${name.toLowerCase()}="${escapeAttr(safe)}"`)
      }
    }
    if (tag === 'img' && !kept.some((one) => one.startsWith(' src='))) {
      return null
    }
    return kept.join('')
  }

  attr(tag: string, name: string, value: string): string | null {
    if (name === 'href') {
      return tag === 'a' && LINK.test(bareUrl(value)) ? value.replace(/[\t\r\n]/g, '').trim() : null
    }
    if (name === 'src') {
      return tag === 'img' ? this.imageSource(bareUrl(value)) : null
    }
    if (name === 'style') {
      const style = safeStyle(value)
      return style === '' ? null : style
    }
    return LOOKS.has(name) ? value : null
  }

  imageSource(url: string): string | null {
    if (REMOTE_IMAGE.test(url)) {
      return url
    }
    const cid = /^cid:(.+)$/i.exec(url)?.[1]
    const renamed = cid === undefined ? undefined : this.images.get(cid)
    return renamed === undefined ? null : `cid:${renamed}`
  }
}

function bodyOf(nodes: readonly Node[]): Element | null {
  for (const node of nodes) {
    if (isElement(node)) {
      if (node.tagName === 'body') {
        return node
      }
      const inner = bodyOf(node.childNodes)
      if (inner !== null) {
        return inner
      }
    }
  }
  return null
}

/**
 * Another sender's HTML made inert for quoting: only formatting elements and attributes remain;
 * scripts, styles, frames, forms, media, comments, event handlers and ids go; links keep http,
 * https, mailto and tel only; CSS that loads or places anything goes; remote images keep their
 * address as the original had it, `cid:` images are renamed by `images` or dropped with any other
 * image source.
 */
export function inertHtml(html: string, images: ReadonlyMap<string, string> = new Map()): string {
  const body = bodyOf(parse(html).childNodes)
  return body === null ? '' : new Sanitiser(images).nodes(body.childNodes)
}
