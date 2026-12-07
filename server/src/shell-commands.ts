import path from 'node:path'
import { shellCommands as lineCommands } from './policy/shell-split.js'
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
