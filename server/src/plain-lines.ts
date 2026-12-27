import { tooLong } from './policy/command-size.js'
import { heredocBody, type Heredoc } from './policy/shell-heredoc.js'

/** A stretch of a shell line, as written. */
export interface Span {
  text: string
  from: number
  to: number
}

/** Where the body of a plain statement's heredoc lies; nothing in it runs or sets a variable. */
interface PlainDoc {
  from: number
  to: number
}

/** One simple command written in the plain part of the grammar. */
export interface PlainStatement {
  /** Its words as written, quotes kept, without redirections. */
  words: Span[]
  /** The files its redirections name. */
  targets: Span[]
  redirected: boolean
  docs: PlainDoc[]
  /** The operator before and after it, '' at the ends of the line. */
  before: string
  after: string
}

/** The statements a line starts with, up to the first thing outside the plain grammar. */
export interface PlainLine {
  statements: PlainStatement[]
  /** The whole line is plain. */
  complete: boolean
}

/** `$NAME`, `${NAME}` or `$?`; no subscript after a bare name, since zsh reads one there. */
const REF = String.raw`\$(?:[A-Za-z_]\w*(?![\w[])|\{[A-Za-z_]\w*\}|\?)`
/** A timestamp, the one substitution read here: it changes nothing. */
const DATE = String.raw`\$\(date(?: [\w+%:-]+)*\)`
const IN_DOUBLE = String.raw`[^"\\$\x60]|\\[^\n]|${REF}|${DATE}`
const PIECE = String.raw`[\w./:@%+,=~*?-]|${REF}|${DATE}|'[^']*'|"(?:${IN_DOUBLE})*"`
const PATTERNS = {
  blank: /[ \t]+/y,
  heredoc: /<<(-?)[ \t]*(['"]?)(\w+)\2(?=[ \t\n;&|>]|$)/y,
  copied: /\d*>&\d(?=[ \t\n;&|]|$)/y,
  redirect: /&>>?|\d*(?:>>|>\||>|<(?![<>&]))/y,
  separator: /&&|\|\||\|&|\||;(?![;&|])|\n/y,
  word: new RegExp(`(?:${PIECE})+`, 'y'),
}
/** Operators a newline after them does not end. */
const JOINS = new Set(['&&', '||', '|', '|&'])

/** What an unquoted heredoc must not hold: all but `$NAME` could run, assign or join lines. */
const ACTIVE_BODY = /[\\`]|\$[^A-Za-z_\s]|\$\w+\[/

const fresh = (before: string): PlainStatement => ({
  words: [],
  targets: [],
  redirected: false,
  docs: [],
  before,
  after: '',
})

/** Reads words, quotes, plain variables, redirections, heredocs and lists; all else stops it. */
class PlainReader {
  private readonly line: string
  private readonly statements: PlainStatement[] = []
  private at = 0
  private current = fresh('')
  private wantsTarget = false
  private pending: { doc: PlainDoc; opened: Heredoc } | null = null

  constructor(line: string) {
    this.line = line
  }

  read(): PlainLine {
    while (this.at < this.line.length) {
      if (!this.step()) {
        return { statements: this.statements, complete: false }
      }
    }
    const complete = this.pending === null && this.finish('')
    return { statements: this.statements, complete }
  }

  private take(kind: keyof typeof PATTERNS): RegExpExecArray | null {
    const pattern = PATTERNS[kind]
    pattern.lastIndex = this.at
    const found = pattern.exec(this.line)
    this.at += found?.[0].length ?? 0
    return found
  }

  private step(): boolean {
    if (this.take('blank') !== null) {
      return true
    }
    const doc = this.take('heredoc')
    if (doc !== null) {
      return this.openDoc(doc)
    }
    const copied = this.take('copied') !== null
    if (copied || this.take('redirect') !== null) {
      const waited = this.wantsTarget
      this.current.redirected = true
      this.wantsTarget = !copied
      return !waited
    }
    const separator = this.take('separator')
    return separator === null ? this.word() : this.separate(separator[0])
  }

  private word(): boolean {
    const from = this.at
    const text = this.take('word')?.[0]
    if (text === undefined) {
      return false
    }
    const list = this.wantsTarget ? this.current.targets : this.current.words
    list.push({ text, from, to: this.at })
    this.wantsTarget = false
    return true
  }

  private openDoc(found: RegExpExecArray): boolean {
    if (this.pending !== null || this.wantsTarget) {
      return false
    }
    const delimiter = found[3] ?? ''
    const doc = { from: 0, to: 0 }
    this.pending = { doc, opened: { delimiter, tabs: found[1] === '-', quoted: found[2] !== '' } }
    this.current.docs.push(doc)
    return true
  }

  private separate(operator: string): boolean {
    return (operator !== '\n' || this.closeDoc()) && this.finish(operator)
  }

  /** Steps over the body of the heredoc the line just ended opened; false when nothing ends it. */
  private closeDoc(): boolean {
    if (this.pending === null) {
      return true
    }
    const { doc, opened } = this.pending
    const read = heredocBody(this.line, this.at, opened)
    if (read === null || (!opened.quoted && ACTIVE_BODY.test(read.body))) {
      return false
    }
    doc.from = this.at
    doc.to = this.at + read.body.length
    this.pending = null
    this.at = Math.min(read.end + 1, this.line.length)
    return true
  }

  /** Ends the current statement; false when an operator has no command before it. */
  private finish(after: string): boolean {
    const { words, redirected, docs, before } = this.current
    if (this.wantsTarget) {
      return false
    }
    if (words.length > 0 || redirected || docs.length > 0) {
      this.statements.push({ ...this.current, after })
      this.current = fresh(after)
      return true
    }
    if (JOINS.has(before)) {
      return after === '\n'
    }
    this.current = fresh(after)
    return after === '\n' || after === ''
  }
}

/** The statements a line starts with, as far as the plain grammar reads it. */
export const plainLine = (line: string): PlainLine =>
  tooLong(line) ? { statements: [], complete: false } : new PlainReader(line).read()
