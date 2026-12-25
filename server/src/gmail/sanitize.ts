import { html as spec, parse, type DefaultTreeAdapterTypes } from 'parse5'
import { safeStyle, type CssMode } from './css.js'

type Node = DefaultTreeAdapterTypes.ChildNode
type Element = DefaultTreeAdapterTypes.Element

/** Elements a fragment keeps as they are; any other element is unwrapped to its content. */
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
/** Attributes that only shape how a fragment looks; new text drops those that recolour or resize. */
const LOOKS = new Set(
  (
    'dir lang align valign width height border cellpadding cellspacing colspan rowspan alt title start type ' +
    'nowrap span'
  ).split(' '),
)
const QUOTED_LOOKS = new Set([...LOOKS, 'bgcolor', 'color', 'face', 'size'])
const LINK = /^(?:https?:|mailto:|tel:)/i
const REMOTE_IMAGE = /^https?:/i
/** The largest HTML Seti parses; anything larger falls back to its text. */
const MAX_INPUT = 4 * 1024 * 1024
/** Deeper nesting than this reads as hostile and falls back to text. */
const MAX_DEPTH = 256

/** How a fragment is made inert. */
export interface InertOptions {
  /** The `cid:` ids the fragment may show, each with the id the reply attaches it under. */
  images: ReadonlyMap<string, string>
  /** Whether `http` and `https` images stay, as the original or the user's signature had them. */
  remoteImages: boolean
  /** Whether class names stay, which only the quote keeps for Gmail's nested quotes. */
  keepClass: boolean
  css: CssMode
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (text: string) => escapeText(text).replace(/"/g, '&quot;')

const isElement = (node: Node): node is Element => 'tagName' in node

/** An address with the whitespace and control characters browsers ignore taken out. */
const bareUrl = (value: string) => value.replace(/[\s\p{Cc}]/gu, '')

class TooDeep extends Error {}

class Sanitiser {
  private readonly options: InertOptions

  constructor(options: InertOptions) {
    this.options = options
  }

  nodes(nodes: readonly Node[], depth: number): string {
    if (depth > MAX_DEPTH) {
      throw new TooDeep()
    }
    return nodes.map((node) => this.node(node, depth)).join('')
  }

  node(node: Node, depth: number): string {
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
      return this.nodes(node.childNodes, depth + 1)
    }
    const attrs = this.attrs(node, tag)
    if (attrs === null) {
      return ''
    }
    const open = `<${tag}${attrs}>`
    return VOID.has(tag) ? open : `${open}${this.nodes(node.childNodes, depth + 1)}</${tag}>`
  }

  /** The attributes the fragment keeps; null when the element must go, as an image it cannot show. */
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
    const { css, keepClass } = this.options
    if (name === 'href') {
      return tag === 'a' && LINK.test(bareUrl(value)) ? value.replace(/[\t\r\n]/g, '').trim() : null
    }
    if (name === 'src') {
      return tag === 'img' ? this.imageSource(bareUrl(value)) : null
    }
    if (name === 'style') {
      const style = safeStyle(value, css)
      return style === '' ? null : style
    }
    if (name === 'class') {
      return keepClass ? value : null
    }
    const looks = css === 'plain' ? LOOKS : QUOTED_LOOKS
    return looks.has(name) ? value : null
  }

  imageSource(url: string): string | null {
    if (REMOTE_IMAGE.test(url)) {
      return this.options.remoteImages ? url : null
    }
    const cid = /^cid:(.+)$/i.exec(url)?.[1]
    const renamed = cid === undefined ? undefined : this.options.images.get(cid)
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
 * HTML made inert for a reply: only formatting elements and attributes remain; scripts, styles,
 * frames, forms, media, comments, event handlers and ids go; links keep http, https, mailto and
 * tel only; CSS keeps only the properties its mode allows; images keep a remote address only when
 * the options allow it and a `cid:` id only when the options map it. Every element is rebuilt and
 * closed here, so no fragment can reach outside itself. Null for HTML past MAX_INPUT, nested
 * past MAX_DEPTH or that fails to parse, which callers replace with text.
 */
export function inertHtml(html: string, options: InertOptions): string | null {
  if (Buffer.byteLength(html, 'utf8') > MAX_INPUT) {
    return null
  }
  try {
    const body = bodyOf(parse(html).childNodes)
    return body === null ? '' : new Sanitiser(options).nodes(body.childNodes, 0)
  } catch {
    return null
  }
}
