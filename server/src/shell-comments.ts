import { heredocAt, heredocBody, type Heredoc } from './policy/shell-heredoc.js'

/** What a bracket or quote holds: commands, a double-quoted string, or text without comments. */
interface Frame {
  kind: 'code' | 'quoted' | 'text'
  close: string
  /** Whether what follows the close starts a word, as after a subshell but not after `$(...)`. */
  freshAfter: boolean
}

/** What closes a `$(`, `${` or `$[`. */
const CLOSES: Readonly<Record<string, string>> = { '(': ')', '{': '}', '[': ']' }
const TOP: Frame = { kind: 'code', close: '', freshAfter: true }
const SEPARATORS = [';', '&', '|', '(', '\n']
const KEYWORDS = new Set(['', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', 'time', '!', '{'])
const LOOK_BACK = 40

/** Whether a `(` after this text opens a subshell rather than a pattern. */
function startsCommand(before: string): boolean {
  const from = Math.max(...SEPARATORS.map((one) => before.lastIndexOf(one)))
  const words = before.slice(from + 1).split(/[ \t]/)
  return from >= 0 && words.every((word) => KEYWORDS.has(word))
}

/** Settings that change which character starts a comment, or whether one can. */
const RESET = /hist_?chars|interactive_?comments/i

/** Finds the comments of a shell line; where shells disagree, a `#` is not one. */
class Comments {
  readonly found = new Map<number, number>()
  private readonly line: string
  private readonly frames: Frame[] = [TOP]
  private docs: Heredoc[] = []
  /** How many backtick commands are open. */
  private ticks = 0
  /** Whether a word may start here, the only place a comment starts. */
  private fresh = true
  /** Set on what this cannot follow, after which nothing reads as a comment. */
  private lost = false

  constructor(line: string) {
    this.line = line
  }

  run(): ReadonlyMap<number, number> {
    let i = this.line.includes('#') && !RESET.test(this.line) ? 0 : this.line.length
    while (i < this.line.length && !this.lost) {
      i = this.step(i)
    }
    return this.found
  }

  private get frame(): Frame {
    return this.frames.at(-1) ?? TOP
  }

  private push(kind: Frame['kind'], close: string, freshAfter = false): void {
    this.frames.push({ kind, close, freshAfter })
    this.ticks += close === '`' ? 1 : 0
    this.fresh = kind === 'code'
  }

  private pop(): void {
    this.fresh = this.frame.freshAfter
    this.ticks -= this.frame.close === '`' ? 1 : 0
    this.frames.pop()
  }

  private step(i: number): number {
    const char = this.line[i] ?? ''
    if (char === '\\') {
      this.fresh &&= this.line[i + 1] === '\n'
      return i + 2
    }
    if (this.frame.close !== '' && this.line.startsWith(this.frame.close, i)) {
      const past = i + this.frame.close.length
      this.pop()
      return past
    }
    const past = this.expansion(char, i)
    if (past !== null) {
      return past
    }
    return this.frame.kind === 'quoted' ? i + 1 : this.unquoted(char, i)
  }

  /** What opens inside double quotes as well as outside them. */
  private expansion(char: string, i: number): number | null {
    if (char === '`') {
      this.push('code', '`')
      return i + 1
    }
    if (char !== '$') {
      return null
    }
    if (this.line.startsWith('((', i + 1)) {
      this.push('text', '))')
      return i + 3
    }
    const open = this.line[i + 1] ?? ''
    const close = CLOSES[open]
    if (close === undefined) {
      return null
    }
    this.push(open === '(' ? 'code' : 'text', close)
    return i + 2
  }

  private unquoted(char: string, i: number): number {
    if (char === "'") {
      return this.singleQuoted(i)
    }
    if (char === '"') {
      this.push('quoted', '"')
      return i + 1
    }
    if (char === '(') {
      return this.paren(i)
    }
    return this.frame.kind === 'code' ? this.code(char, i) : i + 1
  }

  private singleQuoted(i: number): number {
    this.fresh = false
    const end = this.line[i - 1] === '$' ? /(?:[^'\\]|\\.)*'/sy : /[^']*'/y
    end.lastIndex = i + 1
    // Inside "${x:-it's}" shells disagree on whether this quotes.
    this.lost = this.frames.at(-2)?.kind === 'quoted' || !end.test(this.line)
    return end.lastIndex
  }

  private paren(i: number): number {
    if (this.line[i + 1] === '(') {
      this.push('text', '))', true)
      return i + 2
    }
    const before = i < LOOK_BACK ? `;${this.line.slice(0, i)}` : this.line.slice(i - LOOK_BACK, i)
    const code = this.frame.kind === 'code' && (/[=<>]$/.test(before) || startsCommand(before))
    this.push(code ? 'code' : 'text', ')', code && !/[=<>]$/.test(before))
    return i + 1
  }

  private code(char: string, i: number): number {
    if (char === '#' && this.fresh) {
      return this.comment(i)
    }
    if (char === '\n' && this.docs.length > 0) {
      return this.bodies(i)
    }
    if (this.line.startsWith('<<', i)) {
      return this.heredoc(i)
    }
    if (this.fresh && this.line.startsWith('[[', i)) {
      this.push('text', ' ]]')
      return i + 2
    }
    // A case pattern closes with a bracket nothing opened, which would end the frame early.
    this.lost = this.fresh && this.frames.length > 1 && this.line.startsWith('case', i)
    this.fresh = /[ \t\n;&|]/.test(char)
    return i + 1
  }

  /** A comment runs to the end of its line, or to the backtick that ends the command it is in. */
  private comment(i: number): number {
    const stop = this.ticks > 0 ? /[\n`]/g : /\n/g
    stop.lastIndex = i
    const end = stop.exec(this.line)?.index ?? this.line.length
    this.found.set(i, end)
    return end
  }

  private heredoc(i: number): number {
    this.fresh = false
    if (this.line[i + 2] === '<') {
      return i + 3
    }
    const doc = heredocAt(this.line, i)
    if (doc !== null) {
      this.docs.push(doc)
    }
    return i + 2
  }

  private bodies(i: number): number {
    let at = i + 1
    for (const doc of this.docs) {
      const read = heredocBody(this.line, at, doc)
      this.lost ||= read === null
      at = read?.end ?? at
    }
    this.docs = []
    this.fresh = true
    return at
  }
}

/** Where each comment of a shell line starts and ends. */
export const commentsOf = (line: string): ReadonlyMap<number, number> => new Comments(line).run()
