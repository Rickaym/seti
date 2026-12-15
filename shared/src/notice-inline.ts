import { inlineEmphasis, type Delim } from './notice-emphasis.js'

/**
 * Inline Markdown as a notice shows it. `raw` is the source a text node came from, so a clipped
 * line can be written back as Markdown; a link's `href` is null unless it is http or https.
 */
export type InlineNode =
  | { type: 'text'; text: string; raw: string }
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em' | 'del'; mark: string; children: InlineNode[] }
  | { type: 'link'; href: string | null; dest: string; children: InlineNode[] }
  | { type: 'break' }

/** A notice's inline tokens before emphasis pairs up: nodes, and runs of `*`, `_` or `~~`. */
export type Token = InlineNode | Delim

const ASCII_PUNCT = /^[!-/:-@[-`{-~]$/
const AUTOLINK = /<(https?:\/\/[^\s<>]+)>/iy
const BARE_URL = /https?:\/\/[^\s<>]+/iy
const URL_END = new Set('.,:;!?\'"*_~')
const WORD = /^[\p{L}\p{N}]$/u
/** The furthest a link's brackets may reach, so unclosed ones cost no more than this each. */
const BRACKET_REACH = 1000

/** The link a destination may open: only http and https, normalised; null for anything else. */
function safeHref(dest: string): string | null {
  try {
    const url = new URL(dest)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

const runLength = (text: string, at: number, char: string) => {
  let end = at
  while (text[end] === char) {
    end++
  }
  return end - at
}

/** Code span content with one space trimmed from each side when both have one, as CommonMark does. */
function codeContent(code: string): string {
  const padded = code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== ''
  return padded ? code.slice(1, -1) : code
}

/** Where the next run of exactly `count` backticks starts at or after `from`; -1 for none. */
function closingTicks(text: string, from: number, count: number): number {
  for (let at = text.indexOf('`', from); at !== -1; at = text.indexOf('`', at)) {
    const length = runLength(text, at, '`')
    if (length === count) {
      return at
    }
    at += length
  }
  return -1
}

/** The index of the bracket that closes the one at `at`, skipping escapes; -1 for none. */
function closingBracket(text: string, at: number, open: string, close: string): number {
  let depth = 0
  const end = Math.min(text.length, at + BRACKET_REACH)
  for (let index = at; index < end; index++) {
    const char = text[index]
    if (char === '\\') {
      index++
    } else if (char === open) {
      depth++
    } else if (char === close && --depth === 0) {
      return index
    }
  }
  return -1
}

/** The destination inside a link's parentheses: `<...>` or up to the first space, title dropped. */
function destination(inside: string): string {
  const trimmed = inside.trim()
  if (trimmed.startsWith('<')) {
    const end = trimmed.indexOf('>')
    return end === -1 ? trimmed : trimmed.slice(1, end)
  }
  return trimmed.split(/\s/, 1)[0] ?? ''
}

/** A bare URL without the punctuation that ends its sentence or an unmatched closing paren. */
function bareUrl(text: string): string {
  const opens = text.split('(').length
  let closes = text.split(')').length
  let end = text.length
  while (end > 0) {
    const last = text.charAt(end - 1)
    if (last === ')' && closes > opens) {
      closes--
    } else if (!URL_END.has(last)) {
      break
    }
    end--
  }
  return text.slice(0, end)
}

/** The match of a sticky pattern at `at`, or null. */
function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  const sticky = new RegExp(pattern)
  sticky.lastIndex = at
  return sticky.exec(text)
}

/** What inline nodes read with their marks gone; a line break reads as `brk`. */
export function plainOf(nodes: readonly InlineNode[], brk = ' '): string {
  return nodes
    .map((node) => {
      if (node.type === 'text' || node.type === 'code') {
        return node.text
      }
      return node.type === 'break' ? brk : plainOf(node.children, brk)
    })
    .join('')
}

const textNode = (text: string, raw = text): InlineNode => ({ type: 'text', text, raw })

/** Reads a line of inline Markdown left to right into tokens. */
class InlineReader {
  readonly tokens: Token[] = []
  private plain = ''
  /** Backtick run lengths with no closing run left, so each is looked for once. */
  private readonly unclosed = new Set<number>()

  private readonly text: string
  private readonly links: boolean

  constructor(text: string, links: boolean) {
    this.text = text
    this.links = links
  }

  read(): Token[] {
    let at = 0
    while (at < this.text.length) {
      const next = this.step(at)
      if (next === null) {
        this.plain += this.text.charAt(at)
        at++
      } else {
        at = next
      }
    }
    this.flush()
    return this.tokens
  }

  private flush(): void {
    if (this.plain !== '') {
      this.tokens.push(textNode(this.plain))
      this.plain = ''
    }
  }

  private push(token: Token, next: number): number {
    this.flush()
    this.tokens.push(token)
    return next
  }

  /** One step at `at`: the index after what it read, or null for a plain character. */
  private step(at: number): number | null {
    const char = this.text.charAt(at)
    const next = this.text.charAt(at + 1)
    if (char === '\\') {
      return this.escapeAt(at)
    }
    if (char === '\n') {
      return this.breakAt(at)
    }
    if (char === '`') {
      return this.codeAt(at)
    }
    if (this.links && (char === '[' || (char === '!' && next === '['))) {
      return this.bracketAt(at, char === '!')
    }
    if (this.links && (char === '<' || char === 'h' || char === 'H')) {
      return this.urlAt(at)
    }
    return char === '*' || char === '_' || char === '~' ? this.runAt(at, char) : null
  }

  private escapeAt(at: number): number | null {
    const next = this.text.charAt(at + 1)
    if (next === '\n') {
      return this.breakAt(at + 1)
    }
    return ASCII_PUNCT.test(next) ? this.push(textNode(next, `\\${next}`), at + 2) : null
  }

  private breakAt(at: number): number {
    this.plain = this.plain.trimEnd()
    return this.push({ type: 'break' }, at + 1)
  }

  private codeAt(at: number): number {
    const count = runLength(this.text, at, '`')
    const shut = this.unclosed.has(count) ? -1 : closingTicks(this.text, at + count, count)
    if (shut === -1) {
      this.unclosed.add(count)
      this.plain += '`'.repeat(count)
      return at + count
    }
    const code = codeContent(this.text.slice(at + count, shut).replaceAll('\n', ' '))
    return this.push({ type: 'code', text: code }, shut + count)
  }

  /** A `[label](dest)` link or `![alt](src)` image at `at`; null when the brackets do not close. */
  private bracketAt(at: number, image: boolean): number | null {
    const { text } = this
    const open = image ? at + 1 : at
    const shut = closingBracket(text, open, '[', ']')
    const end = shut === -1 || text[shut + 1] !== '(' ? -1 : closingBracket(text, shut + 1, '(', ')')
    if (end === -1) {
      return null
    }
    const dest = destination(text.slice(shut + 2, end))
    const label = parseInline(text.slice(open + 1, shut), false)
    if (image) {
      const alt = plainOf(label).trim()
      return this.push(textNode(alt === '' ? 'image' : alt, text.slice(at, end + 1)), end + 1)
    }
    return this.push({ type: 'link', href: safeHref(dest), dest, children: label }, end + 1)
  }

  private urlAt(at: number): number | null {
    const { text } = this
    const auto = text[at] === '<' ? matchAt(AUTOLINK, text, at) : null
    if (auto !== null) {
      const url = auto[1] ?? ''
      return this.push({ type: 'link', href: safeHref(url), dest: url, children: [textNode(url)] }, at + auto[0].length)
    }
    const bare = text[at] === '<' || WORD.test(text.charAt(at - 1)) ? null : matchAt(BARE_URL, text, at)
    const url = bare === null ? '' : bareUrl(bare[0])
    const href = url === '' ? null : safeHref(url)
    if (href === null) {
      return null
    }
    return this.push({ type: 'link', href, dest: url, children: [textNode(url)] }, at + url.length)
  }

  private runAt(at: number, char: '*' | '_' | '~'): number {
    const count = runLength(this.text, at, char)
    if (char === '~' && count !== 2) {
      this.plain += '~'.repeat(count)
      return at + count
    }
    return this.push({ type: 'delim', char, count, left: count, open: false, close: false, at }, at + count)
  }
}

/** Reads inline Markdown into nodes: code first, then links, then emphasis as CommonMark pairs it. */
export function parseInline(text: string, links = true): InlineNode[] {
  return inlineEmphasis(text, new InlineReader(text, links).read())
}
