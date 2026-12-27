import path from 'node:path'
import { commentsOf } from './shell-comments.js'

/** A redirection of a simple command, such as `2>` to `/dev/null` or `>&` to `1`. */
export interface Redirect {
  op: string
  target: string
}

/** One simple command of a shell line: its words with quotes removed, and its redirections. */
export interface ShellCommand {
  words: string[]
  redirects: Redirect[]
}

type Token = { kind: 'word'; text: string } | { kind: 'op'; text: string } | { kind: 'break' }

const REDIRECTS = ['&>>', '&>', '>>', '>|', '>&', '<<<', '<<-', '<<', '<>', '<&', '>', '<']
const BREAKS = ['&&', '||', ';;', ';', '|&', '|', '&', '\n', '(', ')', '`']
const DOUBLE_QUOTE_ESCAPES = new Set(['$', '`', '"', '\\', '\n'])

/** The text of a double-quoted string starting at `open`, and the index past its closing quote. */
function doubleQuoted(line: string, open: number): [string, number] {
  let text = ''
  let i = open + 1
  while (i < line.length && line[i] !== '"') {
    const next = line[i + 1]
    if (line[i] === '\\' && next !== undefined && DOUBLE_QUOTE_ESCAPES.has(next)) {
      text += next === '\n' ? '' : next
      i += 2
    } else {
      text += line[i] ?? ''
      i += 1
    }
  }
  return [text, i + 1]
}

/** Splits a shell line into words, redirection operators and command breaks, as a shell reads it. */
class Lexer {
  readonly tokens: Token[] = []
  private readonly line: string
  private readonly comments: ReadonlyMap<number, number>
  private word = ''
  private started = false
  private quoted = false

  constructor(line: string) {
    this.line = line
    this.comments = commentsOf(line)
  }

  run(): Token[] {
    let i = 0
    while (i < this.line.length) {
      i = this.step(i)
    }
    this.end()
    return this.tokens
  }

  private add(text: string, quoted: boolean): void {
    this.word += text
    this.started = true
    this.quoted ||= quoted
  }

  private end(): void {
    if (this.started) {
      this.tokens.push({ kind: 'word', text: this.word })
    }
    this.word = ''
    this.started = false
    this.quoted = false
  }

  private step(i: number): number {
    const char = this.line[i] ?? ''
    if (char === '\\') {
      const next = this.line[i + 1] ?? ''
      this.add(next === '\n' ? '' : next, false)
      return i + 2
    }
    if (char === "'") {
      const close = this.line.indexOf("'", i + 1)
      const stop = close === -1 ? this.line.length : close
      this.add(this.line.slice(i + 1, stop), true)
      return stop + 1
    }
    if (char === '"') {
      const [text, next] = doubleQuoted(this.line, i)
      this.add(text, true)
      return next
    }
    if (char !== '\n' && /\s/.test(char)) {
      this.end()
      return i + 1
    }
    const comment = this.started ? undefined : this.comments.get(i)
    return comment ?? this.operator(i) ?? this.plain(char, i)
  }

  private operator(i: number): number | null {
    const op = REDIRECTS.find((candidate) => this.line.startsWith(candidate, i))
    if (op !== undefined) {
      // A number right before a redirection is the descriptor it redirects, not a word.
      if (this.started && !this.quoted && /^\d+$/.test(this.word)) {
        this.word = ''
        this.started = false
      }
      this.end()
      this.tokens.push({ kind: 'op', text: op })
      return i + op.length
    }
    const brk = BREAKS.find((candidate) => this.line.startsWith(candidate, i))
    if (brk === undefined) {
      return null
    }
    this.end()
    this.tokens.push({ kind: 'break' })
    return i + brk.length
  }

  private plain(char: string, i: number): number {
    this.add(char, false)
    return i + 1
  }
}

/** The simple commands of a shell line, split at pipes, lists, subshells and substitutions. */
export function shellCommands(line: string): ShellCommand[] {
  const commands: ShellCommand[] = []
  let current: ShellCommand = { words: [], redirects: [] }
  const tokens = new Lexer(line).run()
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token?.kind === 'word') {
      current.words.push(token.text)
    } else if (token?.kind === 'op') {
      const next = tokens[i + 1]
      if (next?.kind === 'word') {
        current.redirects.push({ op: token.text, target: next.text })
        i += 1
      }
    } else {
      commands.push(current)
      current = { words: [], redirects: [] }
    }
  }
  commands.push(current)
  return commands.filter((command) => command.words.length > 0 || command.redirects.length > 0)
}

/** Wrappers that run the command after them; xargs hands it arguments no one can see. */
const PREFIXES = new Set([
  'sudo',
  'doas',
  'command',
  'exec',
  'nice',
  'ionice',
  'nohup',
  'setsid',
  'stdbuf',
  'time',
  'timeout',
  'env',
  'xargs',
  'busybox',
])
const KEYWORDS = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until'])

/** Options of a wrapper that take the next word as their value. */
const VALUED: Readonly<Record<string, readonly string[]>> = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U'],
  doas: ['-u', '-C'],
  nice: ['-n'],
  ionice: ['-c', '-n', '-p'],
  env: ['-u', '-C'],
  timeout: ['-s', '-k'],
  xargs: ['-n', '-I', '-L', '-P', '-s', '-d', '-E', '-a'],
}
const DURATION = /^\d+(?:\.\d+)?[smhd]?$/

/** The index past a wrapper at `at`: its options, their values and, for timeout, the duration. */
function pastWrapper(words: readonly string[], at: number): number {
  const wrapper = words[at] ?? ''
  let next = at + 1
  while ((words[next] ?? '').startsWith('-')) {
    next += (VALUED[wrapper] ?? []).includes(words[next] ?? '') ? 2 : 1
  }
  return wrapper === 'timeout' && DURATION.test(words[next] ?? '') ? next + 1 : next
}

/** A simple command: its words past env assignments and wrappers, and whether xargs feeds it. */
export interface SimpleCommand {
  words: string[]
  xargs: boolean
}

export function commandWords(words: readonly string[]): SimpleCommand {
  let start = 0
  let xargs = false
  while (start < words.length) {
    const word = words[start] ?? ''
    if (PREFIXES.has(word)) {
      xargs ||= word === 'xargs'
      start = pastWrapper(words, start)
    } else if (/^\w+=/.test(word) || KEYWORDS.has(word)) {
      start += 1
    } else {
      break
    }
  }
  return { words: words.slice(start), xargs }
}

export const expandHome = (target: string, home: string) => {
  const variable = /^(\$HOME|\$\{HOME\})(\/|$)/.exec(target)
  if (variable !== null) {
    return path.join(home, target.slice(variable[1]?.length ?? 0))
  }
  const user = /^~([\w.-]*)(?=\/|$)/.exec(target)?.[1]
  return user === '' || user === path.basename(home) ? path.join(home, target.slice(user.length + 1)) : target
}

/** The directory a cd moves to, null when it cannot be told; `cd -` goes back to `previous`. */
export function cdTarget(
  words: readonly string[],
  cwd: string | null,
  home: string,
  previous: string | null = null,
): string | null {
  const args = words.slice(1)
  const at = args.findIndex((word) => !/^-[LPe@]+$/.test(word))
  const target = (args[at] === '--' ? args[at + 1] : args[at]) ?? '~'
  if (target === '-') {
    return previous
  }
  if (/[$`]/.test(target.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, ''))) {
    return null
  }
  const expanded = expandHome(target, home)
  if (path.isAbsolute(expanded)) {
    return path.resolve(expanded)
  }
  return /^[~+-]/.test(expanded) || cwd === null ? null : path.resolve(cwd, expanded)
}
