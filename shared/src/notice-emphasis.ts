import type { InlineNode, Token } from './notice-inline.js'

/** A run of `*`, `_` or `~~` at source index `at`; `left` counts the marks no partner used yet. */
export interface Delim {
  type: 'delim'
  char: '*' | '_' | '~'
  count: number
  left: number
  open: boolean
  close: boolean
  at: number
}

const PUNCT = /^[\p{P}\p{S}]$/u
const SPACE = /^\s$/u
const WORD = /^[\p{L}\p{N}]$/u
const IDENTIFIER = /^[\p{L}\p{N}_]{1,64}$/u
const EXTENSION = /^\.[\p{L}\p{N}]/u

const isPunct = (char: string) => PUNCT.test(char)
const isSpace = (char: string) => SPACE.test(char)

/** The character a token shows at one edge; code and links count as a letter. */
function edge(token: Token | undefined, side: 'start' | 'end'): string {
  if (token === undefined || token.type === 'break') {
    return ' '
  }
  if (token.type === 'delim') {
    return token.char
  }
  if (token.type !== 'text') {
    return 'a'
  }
  const { text } = token
  return side === 'start' ? String.fromCodePoint(text.codePointAt(0) ?? 32) : (Array.from(text.slice(-2)).at(-1) ?? ' ')
}

/** Whether a run stays literal: beside a `/` as in a glob, or a `*` inside a word. */
const literalRun = (char: Delim['char'], before: string, after: string) =>
  before === '/' || after === '/' || (char !== '_' && WORD.test(before) && WORD.test(after))

/**
 * Whether a run can open and close emphasis, as CommonMark says, but stricter so code-like
 * text stays literal: see `literalRun`, and no `_` closes before an extension (`__init__.py`).
 */
function flanks(delim: Delim, before: string, after: string, text: string): Pick<Delim, 'open' | 'close'> {
  if (literalRun(delim.char, before, after)) {
    return { open: false, close: false }
  }
  const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before))
  const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after))
  if (delim.char !== '_') {
    return { open: left, close: right }
  }
  const end = delim.at + delim.count
  return {
    open: left && (!right || isPunct(before)),
    close: right && (!left || isPunct(after)) && !EXTENSION.test(text.slice(end, end + 2)),
  }
}

/** Whether two runs may pair: same mark, the rule of three, and no `__name__` dunder. */
function pairs(text: string, opener: Token | undefined, closer: Delim): boolean {
  if (opener?.type !== 'delim' || opener.char !== closer.char || !opener.open || opener.left === 0) {
    return false
  }
  if (opener.char === '~') {
    return true
  }
  const between = text.slice(opener.at + opener.count, closer.at)
  if (opener.char === '_' && opener.count >= 2 && IDENTIFIER.test(between)) {
    return false
  }
  const both = opener.close || closer.open
  const sum = opener.count + closer.count
  return !(both && sum % 3 === 0 && (opener.count % 3 !== 0 || closer.count % 3 !== 0))
}

const literal = (node: InlineNode): node is Extract<InlineNode, { type: 'text' }> =>
  node.type === 'text' && node.raw === node.text

function asNode(token: Token): InlineNode | null {
  if (token.type !== 'delim') {
    return token
  }
  const marks = token.char.repeat(token.left)
  return marks === '' ? null : { type: 'text', text: marks, raw: marks }
}

/** The tokens as nodes: unpaired marks turn literal, and plain neighbours join into one text. */
function finish(tokens: readonly Token[]): InlineNode[] {
  const nodes: InlineNode[] = []
  for (const node of tokens.map(asNode)) {
    const last = nodes.at(-1)
    if (node !== null && last !== undefined && literal(last) && literal(node)) {
      nodes[nodes.length - 1] = { type: 'text', text: last.text + node.text, raw: last.raw + node.raw }
    } else if (node !== null) {
      nodes.push(node)
    }
  }
  return nodes
}

function emphasisType(char: Delim['char'], use: number): 'del' | 'strong' | 'em' {
  if (char === '~') {
    return 'del'
  }
  return use === 2 ? 'strong' : 'em'
}

/** CommonMark's delimiter algorithm over one line's tokens; `bottoms` keeps it linear. */
class Pairing {
  private readonly items: Token[]
  private readonly bottoms = new Map<string, number>()
  private readonly text: string

  constructor(text: string, tokens: readonly Token[]) {
    this.text = text
    this.items = [...tokens]
    this.items.forEach((token, index) => {
      if (token.type === 'delim') {
        const before = edge(this.items[index - 1], 'end')
        Object.assign(token, flanks(token, before, edge(this.items[index + 1], 'start'), text))
      }
    })
  }

  run(): InlineNode[] {
    let index = 0
    while (index < this.items.length) {
      const closer = this.items[index]
      if (closer?.type === 'delim' && closer.close && closer.left > 0) {
        index = this.close(closer, index)
      } else {
        index++
      }
    }
    return finish(this.items)
  }

  /** Pairs the closer at `index` with the nearest opener it may take; returns the next index. */
  private close(closer: Delim, index: number): number {
    const key = `${closer.char}${String(closer.open)}${String(closer.count % 3)}`
    const bottom = this.bottoms.get(key) ?? -1
    let found = index - 1
    while (found > bottom && !pairs(this.text, this.items[found], closer)) {
      found--
    }
    const opener = this.items[found]
    if (found <= bottom || opener?.type !== 'delim') {
      this.bottoms.set(key, index - 1)
      return index + 1
    }
    return this.wrap(found, index)
  }

  /** Wraps what lies between a paired opener and closer; returns the closer's new index. */
  private wrap(open: number, close: number): number {
    const opener = this.items[open] as Delim
    const closer = this.items[close] as Delim
    const use = opener.char === '~' ? 2 : Math.min(2, opener.left, closer.left)
    opener.left -= use
    closer.left -= use
    const children = finish(this.items.slice(open + 1, close))
    const node: InlineNode = { type: emphasisType(opener.char, use), mark: opener.char.repeat(use), children }
    this.items.splice(open + 1, close - open - 1, node)
    for (const [key, bottom] of this.bottoms) {
      if (bottom > open) {
        this.bottoms.set(key, open + 1)
      }
    }
    return open + 2
  }
}

/** Pairs emphasis runs as CommonMark does, each closer with the nearest opener it may take. */
export function inlineEmphasis(text: string, tokens: readonly Token[]): InlineNode[] {
  return new Pairing(text, tokens).run()
}
