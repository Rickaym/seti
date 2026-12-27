import path from 'node:path'
import { shellCommands as lineCommands, NESTING, shellSteps, type ShellStep } from './policy/shell-split.js'
import { stopsOnFailure, type Folders, type SequencedCommand } from './shell-folders.js'
import { commandWords, shellCommands, type SimpleCommand } from './shell-words.js'

/** A program as Seti names it: `/bin/rm` and `./rm` are rm. */
export const named = (simple: SimpleCommand): SimpleCommand => {
  const [program, ...args] = simple.words
  return program === undefined ? simple : { ...simple, words: [path.basename(program), ...args] }
}

/**
 * Every simple command a shell line runs, nested ones included (substitutions, subshells,
 * `sh -c` and `eval`), with its words as the program gets them, past assignments and wrappers.
 */
export const simpleCommands = (line: string): SimpleCommand[] =>
  lineCommands(line).flatMap((text) => shellCommands(text).map((one) => named(commandWords(one.words))))

const namedCommands = (text: string) => shellCommands(text).map((one) => named(commandWords(one.words)))

/** The steps without those that are only a comment, so `&&` reaches past one to the next command. */
function withoutComments(steps: readonly ShellStep[]): ShellStep[] {
  let before: string | null = null
  return steps.flatMap((step) => {
    const joined: ShellStep = before === null ? step : { ...step, before }
    before = step.text.startsWith('#') ? joined.before : null
    return before === null ? [joined] : []
  })
}

/** Called with each command and where it runs; returns its words with aliases replaced. */
type Visit = (simple: SimpleCommand, folders: Folders) => readonly string[]

/**
 * Walks every simple command a line runs in order, nested ones included, following `cd`. What a
 * substitution, a subshell or a script changes stays inside it.
 */
export function walkCommands(line: string, folders: Folders, visit: Visit, depth = 0): void {
  const steps = withoutComments(shellSteps(line)).map((step) => ({ step, commands: namedCommands(step.text) }))
  const heads = steps.map(({ step, commands }): SequencedCommand => ({ words: [], xargs: false, ...commands[0], step }))
  steps.forEach(({ step, commands }, at) => {
    folders.begin(step)
    if (depth < NESTING) {
      step.nested.forEach((script) => {
        walkCommands(script, folders.copy(), visit, depth + 1)
      })
    }
    const inside = folders.copy()
    const own = commands.map((one) => {
      const words = visit(one, inside)
      inside.end(words, null, false)
      return words
    })
    const words = step.text.startsWith('(') ? [] : (own[0] ?? [])
    folders.end(words, step, stopsOnFailure(step, heads.slice(at + 1, at + 5)))
  })
}
