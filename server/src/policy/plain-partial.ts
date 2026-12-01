import { outwardCalls } from './outward.js'
import { movedTo, recognise, type PlainContext, type PlainWrite } from './plain-command.js'
import { plainSteps } from './plain-shell.js'
import { shellParts } from './shell-split.js'

/** One command of a line as written, and whether Seti names it in the headline. */
export interface ShownStep {
  text: string
  write: boolean
}

/** A line Seti cannot account for in full: the writes it names, and every step as written. */
export interface PartialWords {
  /** The writes Seti names, in order, at most two; each is one whole step of the line. */
  writes: PlainWrite[]
  /** How many steps the headline does not name: every other step, reads and the rest included. */
  others: number
  /** Whether the push check finds a write the headline does not name. */
  unsaid: boolean
  steps: ShownStep[]
}

const MAX_WRITES = 2
const FOLDER_MOVES = new Set(['cd', 'pushd', 'popd'])

/** One command of a line as written and the operator after it. */
interface Part {
  text: string
  after: string
}

/**
 * Each part as the line shows it, from where it starts to where the next starts, so a heredoc's
 * body stays with its command and nothing between parts is lost; null when a part is not found.
 */
function shownParts(line: string, parts: readonly Part[]): string[] | null {
  const starts: number[] = []
  let from = 0
  for (const part of parts) {
    const at = line.indexOf(part.text, from)
    if (at < 0) {
      return null
    }
    starts.push(at)
    from = at + part.text.length
  }
  if (line.slice(0, starts[0] ?? 0).trim() !== '') {
    return null
  }
  return parts.map((part, at) => {
    const text = line.slice(starts[at] ?? 0, starts[at + 1] ?? line.length).trimEnd()
    const op = part.after.trim()
    return op !== '' && text.endsWith(op) ? text.slice(0, -op.length).trimEnd() : text
  })
}

/** A part that is one literal command on its own, as its words; null for anything else. */
function oneCommand(text: string, home: string | null): string[] | null {
  const steps = plainSteps(text, home)
  return steps?.length === 1 ? (steps[0]?.words ?? null) : null
}

/** Whether a part may change the folder the rest of the line runs in. */
const movesFolder = (text: string) => text.split(/[\s;&|()]+/).some((word) => FOLDER_MOVES.has(word))

/** A part that opens a loop, branch, group, subshell or function, or may sit inside one. */
const opens = (text: string) =>
  /^(for|while|until|if|case|select|function|do|then|else|elif)\b/.test(text) || /[({]/.test(text)

/**
 * The write each part makes where Seti names it, following the folder a leading `cd` sets. Once
 * a part opens a loop, branch, group or function, no later part is named, since it may run never
 * or many times.
 */
function markWrites(parts: readonly Part[], ctx: PlainContext): (PlainWrite | null)[] {
  let dir = ctx.cwd
  let compound = false
  return parts.map((part, at) => {
    compound = compound || opens(part.text)
    if (compound) {
      return null
    }
    const words = oneCommand(part.text, ctx.home)
    const after = part.after === '&&' ? '&&' : ''
    const moved = words === null ? undefined : movedTo({ words, text: part.text, before: '', after }, at === 0, dir)
    if (moved !== undefined || movesFolder(part.text)) {
      dir = moved ?? null
      return null
    }
    const piped = parts[at - 1]?.after.startsWith('|') === true
    return words === null || piped ? null : recognise(words, dir)
  })
}

/**
 * The writes Seti can name in a line it cannot account for in full, with every step as written.
 * A write counts only as a whole literal step that nothing pipes into, before any loop, branch,
 * group or function; a leading `cd` sets the folder, and a later folder change leaves later
 * pushes unnamed. Null when Seti names no write.
 */
export function partialCommand(line: string, ctx: PlainContext): PartialWords | null {
  const parts = shellParts(line)
  const shown = shownParts(line, parts)
  if (parts.length === 0 || shown === null) {
    return null
  }
  const marks = markWrites(parts, ctx)
  const named = marks.flatMap((write, at) => (write === null ? [] : [{ write, at }])).slice(0, MAX_WRITES)
  if (named.length === 0) {
    return null
  }
  const marked = new Set(named.map((one) => one.at))
  const recognised = marks.filter((write) => write !== null).length
  const actions = new Set(named.map((one) => one.write.action))
  const outward = outwardCalls(line, ctx.cwd, ctx.home)
  return {
    writes: named.map((one) => one.write),
    others: parts.length - named.length,
    unsaid: recognised > named.length || outward.length > named.length || outward.some((c) => !actions.has(c.action)),
    steps: shown.map((text, at) => ({ text, write: marked.has(at) })),
  }
}
