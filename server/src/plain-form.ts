import path from 'node:path'
import { plainLine, type PlainLine, type PlainStatement, type Span } from './plain-lines.js'

/** Bash and zsh builtins and keywords that can set a variable, run text or change how lines read. */
const STATEFUL = new Set(
  (
    '. alias always autoload bg bind break builtin bye caller case chdir command compgen complete compopt ' +
    'continue coproc declare dirs disable disown do done elif else emulate enable end esac eval exec exit export ' +
    'fc fg fi float for foreach function functions getln getopts hash history if in integer jobs let ' +
    'limit local log logout mapfile nocorrect noglob popd print printf private pushd pushln r read readarray ' +
    'readonly rehash repeat return sched select set setopt shift shopt source strftime suspend sysopen sysread ' +
    'test then time times trap ttyctl type typeset ulimit umask unalias unfunction unhash unlimit unset ' +
    'unsetopt until vared wait whence where while zcompile zformat zle zmodload zparseopts zpty zregexparse ' +
    'zselect zsocket zstat zstyle ztcp'
  ).split(' '),
)

/** Names a shell sets by itself or reads specially, so they need not hold what a line gives them. */
const SPECIAL = new Set(
  (
    '_ ARGC ARGV0 CDPATH COLUMNS COPROC DIRSTACK EGID ENV ERRNO EUID EXECIGNORE FUNCNAME FUNCNEST GID GLOBIGNORE ' +
    'GROUPS HOME IFS KEYBOARD_HACK KEYTIMEOUT LANG LINENO LINES LISTMAX MAILCHECK MAPFILE MATCH MBEGIN MEND NULLCMD ' +
    'OLDPWD PATH PIPESTATUS POSIXLY_CORRECT PPID PWD RANDOM READNULLCMD REPLY SAVEHIST SECONDS SHELL SHELLOPTS SHLVL ' +
    'SRANDOM TTY TTYIDLE UID USERNAME ZDOTDIR aliases argv builtins cdpath commands dirstack errnos fignore fpath ' +
    'funcfiletrace funcsourcetrace funcstack functions functions_source functrace galiases histchars history ' +
    'historywords jobdirs jobstates jobtexts keymaps langinfo mailpath manpath mapfile match mbegin mend ' +
    'module_path modules nameddirs options parameters patchars path pipestatus prompt psvar reswords saliases ' +
    'signals status sysparams termcap terminfo userdirs usergroups watch widgets'
  ).split(' '),
)
const SPECIAL_KIND = /^(?:BASH|ZSH|zsh|COMP_|EPOCH|HIST|LC_|OPT|PROMPT|PS\d|RPROMPT|TRY_BLOCK_|dis_)/

/** Programs that only read, print or make folders, so no file written in the same line runs. */
const INERT = new Set([
  'cat',
  'tee',
  'mkdir',
  'echo',
  'ls',
  'cd',
  'pwd',
  'wc',
  'head',
  'tail',
  'chmod',
  'touch',
  'date',
])
/** Programs that hand a heredoc on as text. */
const COPIERS = new Set(['cat', 'tee'])

const ASSIGNS = /^([A-Za-z_]\w*)=/
/** A value one word long whichever way it is read: nothing in it splits, expands or globs. */
const LITERAL = /^[A-Za-z_]\w*=(?:([\w./@:+,-]+)|"([\w./@:+,-]+)"|'([\w./@:+,-]+)')$/
const PROGRAM = /^(?:([\w./+][\w./+-]*)|"([\w./+][\w./+-]*)")$/
const HARMLESS_SET = /^-[eux]+(?:o pipefail)?$/
/** A use whose value stands as written: at a word's start, and no zsh subscript or modifier after. */
const USE = /(?<=^|["=])\$(?:(\w+)|\{(\w+)\})(?=[/"]|$)/g

interface Edit {
  from: number
  to: number
  text: string
}

const nameOf = (span: Span) => ASSIGNS.exec(span.text)?.[1]
const special = (name = '') => SPECIAL.has(name) || SPECIAL_KIND.test(name)
const programOf = (text: string) => {
  const found = PROGRAM.exec(text)
  return found?.[1] ?? found?.[2]
}

/** A statement cut into its leading assignments and the command after them. */
function split({ words }: PlainStatement): { assigned: Span[]; rest: Span[] } {
  const at = words.findIndex((word) => nameOf(word) === undefined)
  return at === -1 ? { assigned: words, rest: [] } : { assigned: words.slice(0, at), rest: words.slice(at) }
}

/** Follows the variables a line sets to one literal word, for as long as nothing else can set one. */
class Literals {
  readonly edits: Edit[] = []
  private readonly known = new Map<string, string>()
  /** Known names that `a && X=1` set, which hold only while the `&&` chain goes on. */
  private readonly chained = new Set<string>()
  private readonly spent = new Set<string>()

  /** Reads one statement; false when a variable may hold anything from here on. */
  step(statement: PlainStatement): boolean {
    if (statement.before !== '&&') {
      this.chained.forEach((name) => {
        this.spend(name)
      })
    }
    const { assigned, rest } = split(statement)
    if (assigned.some((word) => special(nameOf(word)))) {
      return false
    }
    if (rest.length === 0) {
      return this.learn(statement, assigned)
    }
    if (rest[0]?.text === 'export') {
      return assigned.length === 0 && this.exported(statement, rest.slice(1))
    }
    const program = programOf(this.filled(rest[0]?.text ?? ''))
    if (program === undefined || (STATEFUL.has(program) && !harmlessSet(rest))) {
      return false
    }
    // A cd that fails leaves the old folder, so where it goes stays unknown.
    const args = program === 'cd' ? [] : rest.slice(1)
    for (const span of [...args, ...statement.targets]) {
      const text = this.filled(span.text)
      if (text !== span.text) {
        this.edits.push({ from: span.from, to: span.to, text })
      }
    }
    assigned.forEach((word) => {
      this.spend(nameOf(word) ?? '')
    })
    return true
  }

  private spend(name: string): void {
    this.known.delete(name)
    this.chained.delete(name)
    this.spent.add(name)
  }

  private exported(statement: PlainStatement, words: readonly Span[]): boolean {
    const plain = words.every((word) => LITERAL.test(word.text) && !special(nameOf(word)))
    return words.length > 0 && plain && this.learn(statement, words)
  }

  private learn({ before, after, redirected }: PlainStatement, words: readonly Span[]): boolean {
    if (redirected) {
      return false
    }
    const runs = ['', ';', '\n', '&&'].includes(before) && ['', ';', '\n', '&&'].includes(after)
    for (const word of words) {
      const name = nameOf(word) ?? ''
      const found = LITERAL.exec(word.text)
      const value = found?.[1] ?? found?.[2] ?? found?.[3]
      if (value === undefined || !runs || this.known.has(name) || this.spent.has(name)) {
        this.spend(name)
      } else {
        this.known.set(name, value)
        if (before === '&&') {
          this.chained.add(name)
        }
      }
    }
    return true
  }

  /** The word with each known variable filled in; single quotes keep theirs as text. */
  private filled(text: string): string {
    return text.includes("'")
      ? text
      : text.replace(USE, (use, bare: string | undefined, braced: string | undefined) => {
          return this.known.get(bare ?? braced ?? '') ?? use
        })
  }
}

const harmlessSet = (rest: readonly Span[]) =>
  rest[0]?.text === 'set' &&
  HARMLESS_SET.test(
    rest
      .slice(1)
      .map((word) => word.text)
      .join(' '),
  )

function literalEdits({ statements }: PlainLine): Edit[] {
  const literals = new Literals()
  statements.every((statement) => literals.step(statement))
  return literals.edits
}

/** Whether a statement can neither run a file the line wrote nor change what a program name means. */
function inert(statement: PlainStatement): boolean {
  const { assigned, rest } = split(statement)
  return rest.length === 0
    ? assigned.every((word) => !special(nameOf(word)))
    : assigned.length === 0 && (INERT.has(rest[0]?.text ?? '') || harmlessSet(rest))
}

/** Whether a statement writes a file that could pass for a program the line runs. */
function shadows({ words, targets }: PlainStatement): boolean {
  const written = words[0]?.text === 'tee' ? [...targets, ...words.slice(1)] : targets
  return written.some(({ text }) => {
    const name = path.basename(text.replace(/["'\\]/g, '')).toLowerCase()
    return /[$*?]/.test(text) || INERT.has(name)
  })
}

/** Heredoc bodies that are only text: a copier takes them and nothing in the line runs a file. */
function textEdits({ statements, complete }: PlainLine): Edit[] {
  if (!complete || !statements.every(inert) || statements.some(shadows)) {
    return []
  }
  return statements
    .filter(({ words, after }) => COPIERS.has(words[0]?.text ?? '') && after !== '|' && after !== '|&')
    .flatMap(({ docs }) => docs.map(({ from, to }) => ({ from, to, text: '' })))
}

/** The same commands with sure literal variables filled in and sure text in heredocs left out. */
export function plainForm(line: string): string {
  const read = plainLine(line)
  const edits = [...literalEdits(read), ...textEdits(read)].sort((a, b) => a.from - b.from)
  const starts = [0, ...edits.map((edit) => edit.to)]
  return starts.map((from, at) => line.slice(from, edits[at]?.from ?? line.length) + (edits[at]?.text ?? '')).join('')
}
