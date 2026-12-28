import { spend } from './budget.js'
import { redirectStarts } from './shell-redirects.js'

/** A file a command writes or reads through a redirection. */
interface Redirect {
  dir: 'out' | 'in'
  target: string
}

/** One command as allow rules see it. */
export interface CommandShape {
  /** The texts an allow rule may match: as written, and past safe variables and wrappers. */
  forms: string[]
  /** Its words, quotes removed, past safe variables and wrappers. */
  words: string[]
  redirects: Redirect[]
  /** Runs another program or acts on files through a flag, so only an exact rule approves it. */
  exactOnly: boolean
}

/** The quote a character opens or closes, or the one still open. */
function nextQuote(quote: string | null, char: string): string | null {
  if (quote === null) {
    return char === '"' || char === "'" ? char : null
  }
  return quote === char ? null : quote
}

const SPACE = /\s/

/** Splits a command at unquoted whitespace and at each of `starts`, quotes kept. */
function wordsAt(text: string, starts: readonly number[]): string[] {
  const words: string[] = []
  let start = 0
  let next = 0
  const cut = (end: number) => {
    for (let at = starts[next]; at !== undefined && at < end; at = starts[next]) {
      words.push(text.slice(start, at))
      start = at
      next += 1
    }
    words.push(text.slice(start, end))
    start = end + 1
  }
  let quote: string | null = null
  for (let i = 0; i < text.length; i += 1) {
    spend()
    const char = text[i] ?? ''
    if (char === '\\' && quote !== "'") {
      i += 1
    } else if (quote === null && SPACE.test(char)) {
      cut(i)
    } else {
      quote = nextQuote(quote, char)
    }
  }
  cut(text.length)
  return words.filter((w) => w !== '')
}

/** Splits a command into words as written, quotes kept, redirections apart from other words. */
export const rawWords = (text: string): string[] => wordsAt(text, redirectStarts(text))

/** A word with its backslash escapes resolved and every quote dropped, as allow rules read it. */
export const unquote = (word: string) => word.replace(/\\(.)/g, '$1').replace(/["']/g, '')

const REDIRECT = /^(?:\d*|\{[A-Za-z_]\w*\})(&>>|&>\||&>|>>|>\||>&|<<<|<<-?|<&|<>|>|<)(.*)$/s
const NO_FILE = /^(\/dev\/(null|stdout|stderr|fd\/\d+)|\d+|-)$/

function redirectOf(op: string, target: string): Redirect | null {
  const file = unquote(target)
  if (op.startsWith('<<') || NO_FILE.test(file) || ((op === '>&' || op === '<&') && /^\d*-?$/.test(file))) {
    return null
  }
  return { dir: op === '<' || op === '<>' || op === '<&' ? 'in' : 'out', target: file }
}

/** The words of a command without its redirections, and the files those name. */
function withoutRedirects(words: readonly string[]): { words: string[]; redirects: Redirect[] } {
  const kept: string[] = []
  const redirects: Redirect[] = []
  for (let i = 0; i < words.length; i += 1) {
    const match = REDIRECT.exec(words[i] ?? '')
    if (match === null) {
      kept.push(words[i] ?? '')
      continue
    }
    const target = match[2] === '' ? (words[i + 1] ?? '') : (match[2] ?? '')
    i += match[2] === '' ? 1 : 0
    const redirect = redirectOf(match[1] ?? '', target)
    if (redirect !== null) {
      redirects.push(redirect)
    }
  }
  return { words: kept, redirects }
}

const ASSIGNMENT = /^([A-Za-z_]\w*)=/
const SAFE_VARIABLES = /^(LANG|LANGUAGE|LC_[A-Z]+|NO_COLOR|FORCE_COLOR|TERM|TZ|NODE_ENV|CI)$/

const isSafeAssignment = (word: string) => {
  const name = ASSIGNMENT.exec(word)?.[1]
  return name !== undefined && SAFE_VARIABLES.test(name) && !/[$`]/.test(word)
}

const DURATION = /^\d+(\.\d+)?[smhd]?$/

/** How many words to skip from `from` while each is an option, the ones in `paired` with a value. */
function options(words: readonly string[], from: number, paired: readonly string[]): number {
  let at = from
  while ((words[at] ?? '').startsWith('-')) {
    at += paired.includes(words[at] ?? '') ? 2 : 1
  }
  return at
}

type WrapperSpan = (words: readonly string[], at: number) => number | null

/** Wrappers Claude Code strips before matching: how many words each takes, or null when not one. */
const WRAPPERS = new Map<string, WrapperSpan>([
  [
    'timeout',
    (words, at) => {
      const end = options(words, at + 1, ['-s', '-k', '--signal', '--kill-after'])
      return DURATION.test(words[end] ?? '') ? end + 1 - at : null
    },
  ],
  ['time', (words, at) => options(words, at + 1, []) - at],
  ['nice', (words, at) => options(words, at + 1, ['-n']) - at],
  ['nohup', () => 1],
  ['noglob', () => 1],
  ['builtin', () => 1],
  ['stdbuf', (words, at) => options(words, at + 1, ['-i', '-o', '-e']) - at],
  ['command', (words, at) => (['-v', '-V'].includes(words[at + 1] ?? '') ? null : options(words, at + 1, []) - at)],
  ['xargs', (words, at) => ((words[at + 1] ?? '-').startsWith('-') ? null : 1)],
])

/** Programs that run another program they are handed, which a wildcard rule never approves. */
const EXEC_WRAPPERS = new Set([
  'watch',
  'setsid',
  'ionice',
  'flock',
  'env',
  'sudo',
  'doas',
  'exec',
  'nsenter',
  'chroot',
  'unshare',
  'taskset',
  'chrt',
  'parallel',
  'script',
  'unbuffer',
  'systemd-run',
  'runuser',
  'su',
  'strace',
  'ltrace',
  'xargs',
])

const FIND_ACTIONS = new Set([
  '-exec',
  '-execdir',
  '-ok',
  '-okdir',
  '-delete',
  '-rm',
  '-fprint',
  '-fprint0',
  '-fprintf',
  '-fls',
  '-files0-from',
])

/** Steps past this many are not kept: real lines lead with a few assignments and wrappers. */
export const MAX_STEPS = 32

/** Where each step past leading assignments and wrappers starts, as indexes into the words. */
interface Steps {
  /** The first `MAX_STEPS` starts, then the last one; the first is always 0. */
  starts: number[]
  /** Whether every start is kept, so forms past the cap are not missing. */
  complete: boolean
}

/** Strips leading assignments that pass `assignment` and the wrappers after them, in one pass. */
function strip(raw: readonly string[], assignment: (word: string) => boolean): Steps {
  const plain = raw.map(unquote)
  const starts = [0]
  let at = 0
  let skipped = false
  for (;;) {
    const span = assignment(raw[at] ?? '') ? 1 : (WRAPPERS.get(plain[at] ?? '')?.(plain, at) ?? null)
    if (span === null || span <= 0 || at + span >= raw.length) {
      break
    }
    at += span
    if (starts.length < MAX_STEPS) {
      starts.push(at)
    } else {
      skipped = true
    }
  }
  if (skipped) {
    starts.push(at)
  }
  return { starts, complete: !skipped }
}

/** One command as allow rules see it, from its text as written. */
export const commandShape = (text: string): CommandShape => shapeOf(rawWords(text))

/** Text that is surely data: only a `<` or `>` that starts a word redirects. */
export const dataShape = (text: string): CommandShape => shapeOf(wordsAt(text, []))

function shapeOf(given: readonly string[]): CommandShape {
  const { words: raw, redirects } = withoutRedirects(given)
  const { starts } = strip(raw, isSafeAssignment)
  const last = raw.slice(starts[starts.length - 1] ?? 0)
  const words = last.map(unquote)
  const [program = '', ...args] = words
  const exactOnly = EXEC_WRAPPERS.has(program) || (program === 'find' && args.some((arg) => FIND_ACTIONS.has(arg)))
  const forms = [...new Set([raw.join(' '), last.join(' ')])]
  return { forms, words, redirects, exactOnly }
}

/** The texts deny and ask rules match, and whether they are all there. */
export interface DenyForms {
  forms: string[]
  /**
   * False past `MAX_STEPS` leading assignments and wrappers, or as many words an exec wrapper
   * may run: the first forms and the last are kept, and the line counts as not read.
   */
  complete: boolean
}

/** Where an exec wrapper at `from` may start the program it runs: each later non-option word. */
function handedStarts(words: readonly string[], from: number): Steps {
  if (!EXEC_WRAPPERS.has(unquote(words[from] ?? ''))) {
    return { starts: [], complete: true }
  }
  const starts: number[] = []
  for (let i = from + 1; i < words.length; i += 1) {
    if (!(words[i] ?? '').startsWith('-')) {
      if (starts.length === MAX_STEPS) {
        return { starts, complete: false }
      }
      starts.push(i)
    }
  }
  return { starts, complete: true }
}

/** A command's words without redirections, and where each form deny and ask rules match starts. */
export interface DenyWords {
  words: string[]
  /** Each form is `words.slice(start)`: past assignments and wrappers, and what exec wrappers run. */
  starts: number[]
  complete: boolean
}

export function denyWords(text: string): DenyWords {
  const { words } = withoutRedirects(rawWords(text))
  const steps = strip(words, (word) => ASSIGNMENT.test(word))
  const handed = handedStarts(words, steps.starts[steps.starts.length - 1] ?? 0)
  const starts = [...steps.starts, ...handed.starts].filter((at) => at < words.length)
  return { words, starts, complete: steps.complete && handed.complete }
}

/** Texts a deny or ask rule may match: past any assignment, each wrapper, what exec wrappers run. */
export function denyRead(text: string): DenyForms {
  const { words, starts, complete } = denyWords(text)
  return { forms: starts.map((at) => words.slice(at).join(' ')), complete }
}

export const denyForms = (text: string): string[] => denyRead(text).forms
