import { commentsOf } from '../shell-comments.js'
import { spend } from './budget.js'
import { tooLong } from './command-size.js'
import { isArithmetic, substitutions, withoutData } from './shell-data.js'
import { rawWords } from './shell-forms.js'
import { heredocAt, heredocBody, runsInput, type Heredoc } from './shell-heredoc.js'

/** A shell line cut into the commands rules match. */
export interface ShellSplit {
  /** The line's own commands, split at `&& || ; | |& &` and newlines, as written. */
  top: string[]
  /** Every command the line runs: its own, and those in substitutions, subshells, loops, scripts. */
  all: string[]
  /** Whether allow rules may approve it: fully read, with no nesting, heredoc or loose operator. */
  plain: boolean
  /** Scripts nest deeper than Seti reads, so `all` may miss commands and the line is not read. */
  deep: boolean
  /** Those of `all` that are surely data: in a heredoc's body, in arithmetic or in a `[[` test. */
  data: ReadonlySet<string>
}

/** Claude Code prompts for longer commands whatever the rules say. */
const MAX_CHARS = 10_000
/** Substitutions, subshells and shell scripts read this deep; each level reads its text once. */
export const NESTING = 5

interface Scan {
  parts: string[]
  /** The operator that ends each part, '' for the last. */
  ops: string[]
  inner: string[]
  /** The index of the part each inner script sits in. */
  innerAt: number[]
  /** The indexes of the inner scripts that are arithmetic. */
  arithmetic: Set<number>
  complete: boolean
  nested: boolean
}

const OPERATORS = ['&&', '||', '|&', ';;', '|', ';', '\n', '&']
/** Redirections whose `&` or `|` joins no commands. */
const REDIRECTS = ['>|', '>&', '<&', '&>']

/** Reads one shell line, tracking quotes and brackets, without running anything. */
class Scanner {
  readonly scan: Scan = {
    parts: [],
    ops: [],
    inner: [],
    innerAt: [],
    arithmetic: new Set(),
    complete: true,
    nested: false,
  }
  private quote: string | null = null
  /** Open brackets: where each opened, and the quote it opened inside, which its close restores. */
  private readonly opens: { at: number; quote: string | null }[] = []
  private tick = -1
  private tickQuote: string | null = null
  private start = 0
  private dangling = false
  /** Heredocs opened on the current line, whose bodies start at its end. */
  private docs: Heredoc[] = []
  private readonly line: string
  private readonly comments: ReadonlyMap<number, number>

  /** Whether heredoc bodies read as data rather than as commands. */
  private readonly docsAsData: boolean
  /** Per delimiter, the earliest place its line was looked for and not found, so never again. */
  private readonly unended = new Map<string, number>()

  constructor(line: string, docsAsData = false) {
    this.line = line
    this.comments = tooLong(line) ? new Map() : commentsOf(line)
    this.docsAsData = docsAsData
  }

  /** A line over the size bound reads as no commands and incomplete, without a look inside. */
  run(): Scan {
    if (tooLong(this.line)) {
      this.scan.complete = false
      return this.scan
    }
    let i = 0
    while (i < this.line.length) {
      i = this.step(i)
    }
    this.cut(this.line.length, '')
    if (this.quote !== null || this.opens.length > 0 || this.tick !== -1 || this.dangling) {
      this.scan.complete = false
    }
    return this.scan
  }

  private cut(at: number, op: string): void {
    const part = this.line.slice(this.start, at).trim()
    if (part !== '') {
      this.scan.parts.push(part)
      this.scan.ops.push(op)
      this.dangling = false
    }
  }

  /** Encloses a bracket's text unless another bracket holds it, which reads it at the next level. */
  private encloseOuter(from: number, to: number): void {
    if (this.opens.length === 0 && this.tick === -1) {
      if (isArithmetic(this.line, from, to)) {
        this.scan.arithmetic.add(this.scan.inner.length)
      }
      this.enclose(this.line.slice(from, to))
    }
  }

  private enclose(text: string): void {
    this.scan.inner.push(text)
    this.scan.innerAt.push(this.scan.parts.length)
  }

  /**
   * Skips the bodies of the heredocs opened on the line a newline at `i` ends, as data: only a
   * body handed to a shell, or the substitutions in an unquoted one, run. A body no delimiter
   * line ends stays read as commands. Returns where reading goes on, or null to read on as usual.
   */
  private heredocs(i: number): number | null {
    const docs = this.docs
    const runs = runsInput(this.line.slice(this.line.lastIndexOf('\n', i - 1) + 1, i))
    this.docs = []
    const bodies: string[] = []
    let at = i + 1
    for (const doc of docs) {
      const read = this.body(at, doc)
      if (read === null) {
        return null
      }
      bodies.push(...bodyScripts(read.body, doc, runs))
      at = read.end
    }
    if (this.opens.length > 0 || this.tick !== -1) {
      return at
    }
    bodies.forEach((script) => {
      this.enclose(script)
    })
    this.cut(i, '\n')
    this.start = at
    this.dangling = false
    return at
  }

  private body(at: number, doc: Heredoc): { body: string; end: number } | null {
    const key = `${String(doc.tabs)}:${doc.delimiter}`
    if ((this.unended.get(key) ?? Infinity) <= at) {
      return null
    }
    const read = heredocBody(this.line, at, doc)
    if (read === null) {
      this.unended.set(key, at)
    }
    return read
  }

  private step(i: number): number {
    spend()
    const char = this.line[i] ?? ''
    if (char === '\n' && this.quote === null && this.docs.length > 0) {
      const next = this.heredocs(i)
      if (next !== null) {
        return next
      }
    }
    if (char === '\\' && this.quote !== "'") {
      return i + 2
    }
    if (this.quote === "'") {
      this.quote = char === "'" ? null : this.quote
      return i + 1
    }
    if (this.quote === '"') {
      return this.inDoubleQuotes(char, i)
    }
    if (char === "'" || char === '"') {
      this.quote = char
      return i + 1
    }
    return this.unquoted(char, i)
  }

  private unquoted(char: string, i: number): number {
    return this.comment(i) ?? this.bracket(char, i) ?? this.operator(i) ?? i + 1
  }

  /** Skips a comment; one that reads as more than words is left for a person to approve. */
  private comment(i: number): number | null {
    const end = this.comments.get(i) ?? null
    if (end !== null && /['"`\\$();|&<>]/.test(this.line.slice(i, end))) {
      this.scan.complete = false
    }
    return end
  }

  /** Inside double quotes only a substitution opens; it reads as a line of its own. */
  private inDoubleQuotes(char: string, i: number): number {
    if (char === '"') {
      this.quote = null
      return i + 1
    }
    if (char === '`' || (char === '$' && this.line[i + 1] === '(')) {
      const at = char === '`' ? i : i + 1
      this.bracket(this.line[at] ?? '', at)
      return at + 1
    }
    return i + 1
  }

  private bracket(char: string, i: number): number | null {
    if (char === '`') {
      this.backtick(i)
      return i + 1
    }
    if (char === '(') {
      this.scan.nested = true
      this.opens.push({ at: i, quote: this.quote })
      this.quote = null
      return i + 1
    }
    if (char === ')') {
      const open = this.opens.pop()
      if (open === undefined) {
        this.scan.complete = false
      } else {
        this.encloseOuter(open.at + 1, i)
        this.quote = open.quote
      }
      return i + 1
    }
    return null
  }

  private backtick(i: number): void {
    this.scan.nested = true
    if (this.tick === -1) {
      this.tick = i
      this.tickQuote = this.quote
      this.quote = null
    } else {
      const from = this.tick + 1
      this.tick = -1
      this.encloseOuter(from, i)
      this.quote = this.tickQuote
    }
  }

  private operator(i: number): number | null {
    if (this.line.startsWith('<<', i) && !this.line.startsWith('<<<', i)) {
      this.scan.complete = false
      const doc = this.docsAsData ? heredocAt(this.line, i) : null
      if (doc !== null) {
        this.docs.push(doc)
      }
      return i + 2
    }
    const redirect = REDIRECTS.find((candidate) => this.line.startsWith(candidate, i))
    if (redirect !== undefined) {
      return redirect === '&>' ? i + 1 : i + 2
    }
    if (this.opens.length > 0 || this.tick !== -1) {
      return null
    }
    const op = OPERATORS.find((candidate) => this.line.startsWith(candidate, i))
    if (op === undefined) {
      return null
    }
    this.cut(i, op)
    this.start = i + op.length
    this.dangling = ['&&', '||', '|', '|&'].includes(op)
    return i + op.length
  }
}

/** What a heredoc body runs: all of it when a shell reads it, else an unquoted one's $(...). */
function bodyScripts(body: string, doc: Heredoc, runs: boolean): string[] {
  if (runs) {
    return [body]
  }
  return doc.quoted ? [] : new Scanner(`"${body.split('"').join('\\"')}"`).run().inner
}

const KEYWORDS = /^(?:(?:if|then|else|elif|do|while|until|!|\{|\}|done|fi|esac)\s+)+/
const CONTROL = /^(if|for|while|until|case|select|function|\{|\[\[)\s/

/** A command without the loop, branch and group words in front of it. */
function bare(part: string): string {
  const text = part.replace(KEYWORDS, '').trimEnd()
  return text.replace(/(?<!\S)\}$/, '').trim()
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])

/** A word without the quotes around it. */
const unwrap = (word: string) => (/^(['"]).*\1$/s.test(word) ? word.slice(1, -1) : word)

/** The script a `sh -c` at `at` runs, or null when it runs a file or reads standard input. */
function shellScript(words: readonly string[], at: number): string | null {
  let next = at + 1
  let script = false
  while ((words[next] ?? '').startsWith('-')) {
    script ||= /^-[A-Za-z]*c/.test(words[next] ?? '')
    next += 1
  }
  return script ? (words[next] ?? null) : null
}

/** The script the first `eval` of a command runs: every word after it, later `eval`s included. */
function evalOf(words: readonly string[]): string | null {
  const at = words.indexOf('eval')
  return at === -1 ? null : unwrap(words.slice(at + 1).join(' '))
}

export const evalScript = (part: string): string | null => evalOf(rawWords(part))

/** Scripts a command hands to a shell with `-c` or to `eval`, which run as commands of their own. */
function scripts(part: string): string[] {
  const words = rawWords(part)
  const shells = words.flatMap((word, at) => {
    const script = SHELLS.has(word) ? shellScript(words, at) : null
    return script === null ? [] : [unwrap(script)]
  })
  return [...shells, evalOf(words) ?? ''].filter((script) => script.trim() !== '')
}

/** Every command a line runs, and whether some nest deeper than `NESTING`. */
interface Reach {
  commands: string[]
  deep: boolean
}

/** What a line reads as data rather than as commands: its heredoc bodies, its arithmetic. */
interface AsData {
  docs?: boolean
  arithmetic?: boolean
}

function everything(line: string, depth: number, asData: AsData = {}): Reach {
  const scan = new Scanner(line, asData.docs).run()
  const own = scan.parts.map(bare).filter((part) => part !== '')
  const nested = scan.inner.map((text, at) =>
    asData.arithmetic === true && scan.arithmetic.has(at) ? substitutions(text) : text,
  )
  const inner = [...nested, ...own.flatMap(scripts)]
  if (depth >= NESTING) {
    return { commands: own, deep: inner.length > 0 }
  }
  const deeper = inner.map((one) => everything(one, depth + 1, asData))
  return { commands: [...own, ...deeper.flatMap((reach) => reach.commands)], deep: deeper.some((reach) => reach.deep) }
}

/** One command of a line in order, with what joins it to its neighbours and what it nests. */
export interface ShellStep {
  /** The command without loop, branch and group words. */
  text: string
  /** The operators before and after it, '' at the ends of the line. */
  before: string
  after: string
  /** Whether it sits behind a loop, branch or group word, so it may run never or many times. */
  guarded: boolean
  /** Scripts it runs in a shell of their own: substitutions, subshells, `sh -c` and `eval`. */
  nested: string[]
}

/** Cuts a shell line into its own commands in order, each with the scripts nested in it. */
export function shellSteps(line: string): ShellStep[] {
  const scan = new Scanner(line, true).run()
  const inside = new Map<number, string[]>()
  scan.inner.forEach((text, index) => {
    const at = scan.innerAt[index] ?? -1
    const list = inside.get(at) ?? []
    list.push(text)
    inside.set(at, list)
  })
  const steps = scan.parts.map((part, at) => {
    const text = bare(part)
    const nested = [...(inside.get(at) ?? []), ...scripts(text)]
    return { text, before: scan.ops[at - 1] ?? '', after: scan.ops[at] ?? '', guarded: KEYWORDS.test(part), nested }
  })
  return steps.filter((step) => step.text !== '')
}

/** A line's own commands exactly as written, in order, each with the operator after it. */
export function shellParts(line: string): { text: string; after: string }[] {
  const scan = new Scanner(line, true).run()
  return scan.parts.map((text, at) => ({ text, after: scan.ops[at] ?? '' }))
}

/** Every command a line runs, nested ones included, with heredoc bodies read as data. */
export const shellCommands = (line: string): string[] => [...new Set(everything(line, 0, { docs: true }).commands)]

/** The last line split, since one decision splits the same line at each of its steps. */
let last: { line: string; split: Readonly<ShellSplit> } | null = null

/** Cuts a shell line into its commands, as Claude Code does before it matches Bash rules. */
export function splitShell(line: string): Readonly<ShellSplit> {
  if (last?.line !== line) {
    last = { line, split: Object.freeze(cut(line)) }
  }
  return last.split
}

function cut(line: string): ShellSplit {
  const scan = new Scanner(line).run()
  const top = scan.parts
  const reach = everything(line, 0)
  const plain =
    scan.complete &&
    !scan.nested &&
    top.length > 0 &&
    line.length <= MAX_CHARS &&
    !top.some((part) => CONTROL.test(`${part} `))
  if (plain || !/<<|\(\(|\[\[/.test(line)) {
    return { top, all: [...new Set(reach.commands)], plain, deep: reach.deep, data: new Set() }
  }
  // An odd quote in a heredoc's body hides what follows it, which reading past the body finds.
  const sure = withoutData(line)
  const runs = [false, true].map((docs) => everything(sure, 0, { docs, arithmetic: true }))
  const ran = new Set(runs.flatMap((run) => run.commands))
  const all = new Set([...reach.commands, ...ran])
  const data = new Set([...all].filter((command) => !ran.has(command)))
  return { top, all: [...all], plain, deep: [reach, ...runs].some((run) => run.deep), data }
}
