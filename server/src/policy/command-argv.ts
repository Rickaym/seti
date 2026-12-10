import { tooLong } from './command-size.js'

/** One argument of a plain command line, and where its text stands in the line. */
interface LineWord {
  value: string
  start: number
  end: number
}

/** A command line read as one plain program call, or why it is not one. */
export type LineArgs = { words: LineWord[]; why: null } | { words: null; why: string }

/** Characters that may stand outside quotes: letters, digits and punctuation that never expands. */
const PLAIN = /[\p{L}\p{N}_\-./:=,@+%^~]/u
/** Characters that hide or reorder text on screen: controls, zero-width and direction marks. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
/** A message built by `"$(cat <<'EOF' ... EOF)"`: its quoted delimiter keeps the text literal. */
const HEREDOC_START = /"\$\(cat <<(['"])([A-Za-z_]\w{0,63})\1\n/y
const ASSIGNMENT = /^[A-Za-z_]\w*=/
const OPERATORS = '|&;<>()'
const EXPANDS = '$`'
const GLOBS = '*?[]{}!'
const QUOTE_CLOSED = `'\\''`

const notPlain = (why: string): LineArgs => ({ words: null, why })

/** A part of a word: where it ends and the text it passes, or why the line is not plain. */
interface Part {
  end: number
  text: string
  why: string | null
}

const stopped = (why: string): Part => ({ end: 0, text: '', why })

/** Where the substitution goes on after its heredoc: past blank space, it must close with `)"`. */
function closeAfter(line: string, from: number): number | null {
  let at = from
  while (line[at] === ' ' || line[at] === '\t' || line[at] === '\n') {
    at += 1
  }
  return line.startsWith(')"', at) ? at + 2 : null
}

/** A heredoc substitution that starts at `at`, read as its literal text; null when none starts. */
function heredocAt(line: string, at: number): Part | null {
  HEREDOC_START.lastIndex = at
  const start = HEREDOC_START.exec(line)
  if (start === null) {
    return null
  }
  const delimiter = start[2] ?? ''
  const bodyStart = at + start[0].length
  let lineStart = bodyStart
  let lineEnd = line.indexOf('\n', lineStart)
  while (lineEnd !== -1 && line.slice(lineStart, lineEnd) !== delimiter) {
    lineStart = lineEnd + 1
    lineEnd = line.indexOf('\n', lineStart)
  }
  const end = lineEnd === -1 ? null : closeAfter(line, lineEnd)
  if (end === null) {
    return null
  }
  let text = line.slice(bodyStart, lineStart)
  while (text.endsWith('\n')) {
    text = text.slice(0, -1)
  }
  return { end, text, why: null }
}

/** The text of a double-quoted part that starts at `at`, or why it is not plain. */
function doubleQuoted(line: string, at: number): Part {
  let text = ''
  for (let index = at + 1; index < line.length; index += 1) {
    const char = line[index] ?? ''
    if (char === '"') {
      return { end: index + 1, text, why: null }
    }
    if (EXPANDS.includes(char) || char === '!') {
      return stopped('it expands a variable or a substitution')
    }
    if (char === '\\') {
      const next = line[index + 1] ?? ''
      if (next === '\n') {
        return stopped('it continues on another line')
      }
      text += '"\\$`'.includes(next) ? next : `\\${next}`
      index += 1
      continue
    }
    text += char
  }
  return stopped('a quote never closes')
}

/** Why an unquoted character keeps the line from being one plain call; null when it may stand. */
function unquotedWhy(char: string, first: boolean): string | null {
  if (char === '\n' || OPERATORS.includes(char)) {
    return 'it pipes, redirects or runs more than one command'
  }
  if (EXPANDS.includes(char)) {
    return 'it expands a variable or a substitution'
  }
  if (GLOBS.includes(char) || (first && (char === '#' || char === '~'))) {
    return 'it has a pattern or a comment the shell expands'
  }
  return PLAIN.test(char) || char === '#' ? null : 'it has a character Seti does not read'
}

/** The part of a word that starts at `at`: quoted, a heredoc substitution or one plain character. */
function partAt(line: string, at: number, first: boolean): Part {
  const char = line[at] ?? ''
  if (char === "'") {
    const close = line.indexOf("'", at + 1)
    return close === -1
      ? stopped('a quote never closes')
      : { end: close + 1, text: line.slice(at + 1, close), why: null }
  }
  if (char === '"') {
    return heredocAt(line, at) ?? doubleQuoted(line, at)
  }
  if (char === '\\') {
    const next = line[at + 1] ?? ''
    return next === '' || next === '\n'
      ? stopped('it continues on another line')
      : { end: at + 2, text: next, why: null }
  }
  const why = unquotedWhy(char, first)
  return why === null ? { end: at + 1, text: char, why: null } : stopped(why)
}

const blank = (char: string | undefined) => char === ' ' || char === '\t'

/**
 * Reads a command line as one program call with its arguments, each with where it stands, or
 * says why it is not one: pipes, redirections, several commands, substitutions, variables,
 * patterns, comments, leading assignments, hidden characters and unclosed quotes all stop it.
 * Quoted text and `"$(cat <<'EOF' ... EOF)"` are read as the literal text they pass. A line too
 * long for Seti to read is never one.
 */
export function lineArgs(line: string): LineArgs {
  if (tooLong(line)) {
    return notPlain('it is too long to read')
  }
  if (HIDDEN.test(line.replace(/[\n\t]/g, ''))) {
    return notPlain('it has hidden characters')
  }
  const words: LineWord[] = []
  let at = 0
  while (at < line.length) {
    if (blank(line[at])) {
      at += 1
      continue
    }
    const start = at
    let value = ''
    while (at < line.length && !blank(line[at])) {
      const part = partAt(line, at, at === start)
      if (part.why !== null) {
        return notPlain(part.why)
      }
      value += part.text
      at = part.end
    }
    words.push({ value, start, end: at })
  }
  if (words.length === 0) {
    return notPlain('it runs nothing')
  }
  return ASSIGNMENT.test(line.slice(words[0]?.start ?? 0)) ? notPlain('it sets a variable first') : { words, why: null }
}

/** A value as one shell word that passes it byte for byte: single-quoted, each quote escaped. */
export const shellQuoted = (value: string): string => `'${value.replaceAll("'", QUOTE_CLOSED)}'`

/**
 * The line with argument `index` replaced by `value` and nothing else changed, or null when the
 * new line would not read back as the same arguments with only that one changed. A value with a
 * NUL byte, which no shell argument can hold, is refused too.
 */
export function withArgument(line: string, index: number, value: string): string | null {
  const read = lineArgs(line)
  const word = read.words?.[index]
  if (read.words === null || word === undefined || value.includes('\0')) {
    return null
  }
  const rewritten = `${line.slice(0, word.start)}${shellQuoted(value)}${line.slice(word.end)}`
  const back = lineArgs(rewritten).words
  const expected = read.words.map((one, at) => (at === index ? value : one.value))
  const same = back !== null && back.length === expected.length && back.every((one, at) => one.value === expected[at])
  return same ? rewritten : null
}
