import { spend } from './budget.js'

const OPERATOR = />>|>\||>&|>|<<<|<<-?|<&|<>|</y
/** A file descriptor alone before an operator, which names it: `2>`, `{fd}>`. */
const DESCRIPTOR = /^(?:\d+|\{[A-Za-z_]\w*\})$/
/** A `[[` test as a command's first word: a `<` or `>` in it compares, up to its `]]`. */
const TEST = /^\s*(?:!\s+)?\[\[\s/
/** A `${...}` with nothing quoted, spaced or nested in it, whose `<` and `>` are text. */
const EXPANSION = /\$\{[^\s{}'"`\\$()]*\}/y
const SPACE = /\s/

/**
 * Reads where redirections start in one command, following quotes, escapes and brackets as the
 * splitter does: what closed brackets hold is a command of its own, read there.
 */
class RedirectReader {
  private readonly found: number[] = []
  private quote: string | null = null
  private readonly opens: { at: number; quote: string | null }[] = []
  private tick = -1
  private tickQuote: string | null = null
  private word = 0
  /** Where the last escape or operator ended: an `&` before it belongs to that. */
  private taken = 0
  private inTest: boolean
  private readonly text: string

  constructor(text: string) {
    this.text = text
    this.inTest = TEST.test(text)
  }

  run(): readonly number[] {
    let i = 0
    while (i < this.text.length) {
      spend()
      i = this.step(i)
    }
    return this.found
  }

  private step(i: number): number {
    const char = this.text[i] ?? ''
    if (char === '\\' && this.quote !== "'") {
      this.taken = i + 2
      return i + 2
    }
    if (this.quote === "'") {
      this.quote = char === "'" ? null : this.quote
      return i + 1
    }
    if (this.quote === '"') {
      return this.inDoubleQuotes(char, i)
    }
    return char === '<' || char === '>' ? this.operator(i) : this.unquoted(char, i)
  }

  private unquoted(char: string, i: number): number {
    if (char === '$') {
      EXPANSION.lastIndex = i
      return i + (EXPANSION.exec(this.text)?.[0].length ?? 1)
    }
    if (char === "'" || char === '"') {
      this.quote = char
    } else if (SPACE.test(char)) {
      this.word = i + 1
      this.inTest &&= !(this.outside() && this.text.startsWith(']]', i + 1))
    } else {
      this.bracket(char, i)
    }
    return i + 1
  }

  private inDoubleQuotes(char: string, i: number): number {
    if (char === '"') {
      this.quote = null
    } else if (char === '`') {
      this.bracket(char, i)
    } else if (char === '$' && this.text[i + 1] === '(') {
      this.bracket('(', i + 1)
      return i + 2
    }
    return i + 1
  }

  private bracket(char: string, i: number): void {
    if (char === '(') {
      this.opens.push({ at: i, quote: this.quote })
      this.quote = null
    } else if (char === ')') {
      const open = this.opens.pop()
      if (open !== undefined) {
        this.quote = open.quote
        this.enclosed(open.at)
      }
    } else if (char === '`') {
      this.backtick(i)
    }
  }

  private backtick(i: number): void {
    const from = this.tick
    if (from === -1) {
      this.tick = i
      this.tickQuote = this.quote
      this.quote = null
      return
    }
    this.tick = -1
    this.quote = this.tickQuote
    this.enclosed(from)
  }

  private outside(): boolean {
    return this.opens.length === 0 && this.tick === -1
  }

  /** Drops what was found since `from`, once the outermost bracket that opened there closes. */
  private enclosed(from: number): void {
    while (this.outside() && (this.found.at(-1) ?? -1) > from) {
      this.found.pop()
    }
  }

  private operator(i: number): number {
    OPERATOR.lastIndex = i
    const end = i + (OPERATOR.exec(this.text)?.[0].length ?? 1)
    const substitutes = end === i + 1 && this.text[end] === '('
    if (!substitutes && !(this.inTest && this.outside())) {
      this.found.push(this.startOf(i))
    }
    this.word = i
    this.taken = end
    return end
  }

  /** Where the redirection of the operator at `i` starts: at its descriptor or `&`, if it has one. */
  private startOf(i: number): number {
    if (this.text[i - 1] === '&' && i > this.taken) {
      return i - 1
    }
    return DESCRIPTOR.test(this.text.slice(this.word, i)) ? this.word : i
  }
}

/** Where each redirection of a command starts, wherever the shell reads one: `a>b` has one at 1. */
export const redirectStarts = (text: string): readonly number[] =>
  /[<>]/.test(text) ? new RedirectReader(text).run() : []
