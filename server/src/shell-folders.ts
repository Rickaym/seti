import type { ShellStep } from './policy/shell-split.js'
import { cdTarget } from './shell-words.js'

/** One command as its program gets it, with the operators around it. */
export interface SequencedCommand {
  words: string[]
  xargs: boolean
  /** The command's place in its line; null for one read out of a nested script's text. */
  step: Pick<ShellStep, 'before' | 'after' | 'guarded'> | null
}

const PIPED = new Set(['|', '|&', '&'])
const ALONE = new Set(['', ';', '\n'])
const ENDS = new Set(['exit', 'return'])
const PRINTS = new Set(['echo', 'printf'])

/** Whether the line stops when the command before `rest` fails, as with `|| exit`. */
export function stopsOnFailure(step: SequencedCommand['step'], rest: readonly SequencedCommand[]): boolean {
  const next = rest.find((one) => !PRINTS.has(one.words[0] ?? ''))
  const at = next === undefined ? -1 : rest.indexOf(next)
  return step?.after === '||' && ENDS.has(next?.words[0] ?? '') && (at === 0 || rest[0]?.step?.guarded === true)
}

/** Follows the folder a line's commands run in, and whether a `cd` may have failed. */
export class Folders {
  /** The folder once every `cd` worked, null when it cannot be told. */
  cwd: string | null = null
  /** Whether the line may still be in the folder it started in. */
  unsure = false
  private previous: string | null = null
  /** Folders the line made, so a `cd` into one works. */
  private readonly made: Set<string>
  private readonly home: string
  /** Whether a `cd` in this `&&` list may have failed, which matters once the list ends. */
  private doubt = false
  /** Whether nothing in this `&&` list so far is likely to stop it. */
  private solid = true
  /** Whether `set -e` stops the line at the first command that fails on its own. */
  private strict = false

  constructor(home: string, made: Iterable<string> = []) {
    this.home = home
    this.made = new Set(made)
  }

  copy(): Folders {
    const copy = new Folders(this.home, this.made)
    copy.cwd = this.cwd
    copy.unsure = this.unsure
    copy.previous = this.previous
    copy.strict = this.strict
    return copy
  }

  /** Call before each command: a new `&&` list no longer knows that the last one worked. */
  begin(step: SequencedCommand['step']): void {
    if (step !== null && step.before !== '&&') {
      this.unsure ||= this.doubt
      this.doubt = false
      this.solid = !step.guarded && step.before !== '||' && !PIPED.has(step.before)
    }
  }

  /** Call after each command, with whether the line stops if it fails. */
  end(words: readonly string[], step: SequencedCommand['step'], stops: boolean): void {
    if (words[0] === 'cd') {
      this.move(words, step)
    } else if (words[0] === 'mkdir') {
      this.create(words)
    } else if (words[0] === 'set') {
      this.strict ||= words.slice(1).some((word) => /^-[a-z]*e/.test(word) || word === 'errexit')
    } else {
      this.solid = false
    }
    if (stops) {
      this.doubt = false
    }
  }

  private move(words: readonly string[], step: SequencedCommand['step']): void {
    const from = this.cwd
    this.cwd = cdTarget(words, from, this.home, this.previous)
    this.previous = from
    if (step === null) {
      return
    }
    const exists = this.cwd !== null && this.made.has(this.cwd)
    const stops = this.strict && ALONE.has(step.before) && ALONE.has(step.after)
    this.solid &&= !PIPED.has(step.after) && (exists || stops)
    this.doubt = !this.solid
    this.unsure = false
  }

  private create(words: readonly string[]): void {
    for (const word of words.slice(1).filter((one) => !one.startsWith('-') && !/[$`]/.test(one))) {
      const folder = cdTarget(['cd', word], this.cwd, this.home)
      if (folder !== null) {
        this.made.add(folder)
      }
    }
  }
}
