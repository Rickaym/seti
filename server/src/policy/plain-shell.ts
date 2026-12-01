import { rawWords } from './shell-forms.js'
import { shellSteps, splitShell } from './shell-split.js'

/** Characters a plain line may hold outside quotes: words, operators and output redirections. */
const UNQUOTED = /[\w\-./:=,@+%^ \t\n;|&>]/
/** Characters that hide or reorder text on screen: controls, zero-width and direction marks. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const SHOWN_CONTROLS = new Set(['\n', '\t'])

/** Whether a character may stand at this point: inside single quotes, double quotes or none. */
function allowed(char: string, quote: string | null): boolean {
  if (HIDDEN.test(char) && !SHOWN_CONTROLS.has(char)) {
    return false
  }
  if (quote === "'") {
    return true
  }
  if (quote === '"') {
    return !'$`\\!'.includes(char)
  }
  return UNQUOTED.test(char) || char === '"' || char === "'"
}

/** The quote open after a character: one it opens, none once it closes the open one. */
function quoteAfter(char: string, quote: string | null): string | null {
  if (char !== '"' && char !== "'") {
    return quote
  }
  if (quote === null) {
    return char
  }
  return quote === char ? null : quote
}

/**
 * The line with its unquoted line continuations joined, or null when any character could expand,
 * substitute, glob, escape, comment out or hide text: only literal words and operators remain.
 */
export function literalLine(line: string): string | null {
  let quote: string | null = null
  let out = ''
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at] ?? ''
    const joins = quote === null && char === '\\' && line[at + 1] === '\n'
    if (!joins && !allowed(char, quote)) {
      return null
    }
    if (joins) {
      at += 1
    } else {
      quote = quoteAfter(char, quote)
      out += char
    }
  }
  return quote === null ? out : null
}

/** Redirections that only merge or drop output, never write a file. */
const MERGES = new Set(['2>&1', '>&2', '1>&2', '>/dev/null', '1>/dev/null', '2>/dev/null', '&>/dev/null'])
const TO_NULL = new Set(['>', '1>', '2>', '&>'])

/** A word without its quoted parts, to find the operators the shell reads in it. */
const bareText = (word: string) => word.replace(/'[^']*'|"[^"]*"/g, '')

/** The words of a command without its harmless redirections; null when one writes or reads a file. */
export function plainWords(text: string): string[] | null {
  const raw = rawWords(text)
  const kept: string[] = []
  for (let at = 0; at < raw.length; at += 1) {
    const word = raw[at] ?? ''
    if (MERGES.has(word)) {
      continue
    }
    if (TO_NULL.has(word) && raw[at + 1] === '/dev/null') {
      at += 1
      continue
    }
    if (/[>&]/.test(bareText(word))) {
      return null
    }
    kept.push(word)
  }
  return kept
}

/** A word as the program receives it: quotes removed, the text inside them kept as it is. */
export function dequote(word: string): string {
  let quote: string | null = null
  let out = ''
  for (const char of word) {
    if (quote === null && (char === '"' || char === "'")) {
      quote = char
    } else if (quote === char) {
      quote = null
    } else {
      out += char
    }
  }
  return out
}

/** How a command of a plain line joins the one before it. */
export type Join = '' | '&&' | '||' | ';' | '|'

/** One command of a plain line: its words as the program gets them, its text, and its join. */
export interface PlainStep {
  words: string[]
  /** Its words as written, harmless redirections left out. */
  text: string
  before: Join
  after: Join
}

const JOINS: Readonly<Record<string, Join>> = {
  '': '',
  '&&': '&&',
  '||': '||',
  ';': ';',
  '\n': ';',
  '|': '|',
  '|&': '|',
}

const joinOf = (op: string): Join | null => JOINS[op] ?? null

/**
 * The commands of a line Seti can read in full, or null: the line must be literal, complete and
 * flat (no subshell, substitution, loop or background job), joined only by `&&`, `||`, `;`,
 * newlines and pipes.
 */
export function plainSteps(line: string): PlainStep[] | null {
  const literal = literalLine(line)
  if (literal === null || !splitShell(literal).plain) {
    return null
  }
  const steps: PlainStep[] = []
  for (const step of shellSteps(literal)) {
    const words = step.guarded || step.nested.length > 0 ? null : plainWords(step.text)
    const before = joinOf(step.before)
    const after = joinOf(step.after)
    if (words === null || words.length === 0 || before === null || after === null) {
      return null
    }
    steps.push({ words: words.map(dequote), text: words.join(' '), before, after })
  }
  return steps.length === 0 ? null : steps
}
