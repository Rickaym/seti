/** Whether an option is a switch or takes a value. */
type OptionKind = 'switch' | 'value'

/** A command's options by long name, each with its one-letter form where it has one. */
export type OptionSpec = Readonly<Record<string, readonly [OptionKind, string?]>>

/** A command's options as given, by long name, and its other words in order. */
export interface Parsed {
  options: Map<string, string | boolean>
  positionals: string[]
}

const SWITCH_VALUES: Readonly<Record<string, boolean>> = { true: true, false: false }

/** The long name of a word's option: `--name`, `--name=value` or a one-letter `-x`. */
function nameOf(word: string, spec: OptionSpec): string | undefined {
  if (word.startsWith('--')) {
    const name = word.slice(2).split('=')[0] ?? ''
    return Object.hasOwn(spec, name) ? name : undefined
  }
  const letter = word.length === 2 ? word.slice(1) : ''
  return Object.keys(spec).find((name) => letter !== '' && spec[name]?.[1] === letter)
}

/** The value an option takes: after `=`, else the next word; null when it has none. */
function valueOf(
  word: string,
  next: string | undefined,
  kind: OptionKind,
): { value: string | boolean; used: number } | null {
  const joined = word.startsWith('--') && word.includes('=') ? word.slice(word.indexOf('=') + 1) : undefined
  if (kind === 'switch') {
    const value = joined === undefined ? true : SWITCH_VALUES[joined]
    return value === undefined ? null : { value, used: 1 }
  }
  if (joined !== undefined) {
    return { value: joined, used: 1 }
  }
  return next === undefined ? null : { value: next, used: 2 }
}

/**
 * The options and other words of a command, every option one the spec names; null for any other
 * option, a run of one-letter switches, a missing value or `--`, which Seti does not read here.
 */
export function parseOptions(words: readonly string[], spec: OptionSpec): Parsed | null {
  const options = new Map<string, string | boolean>()
  const positionals: string[] = []
  let at = 0
  while (at < words.length) {
    const word = words[at] ?? ''
    if (!word.startsWith('-') || word === '-') {
      positionals.push(word)
      at += 1
      continue
    }
    const name = nameOf(word, spec)
    const kind = name === undefined ? undefined : spec[name]?.[0]
    if (name === undefined || kind === undefined) {
      return null
    }
    const read = valueOf(word, words[at + 1], kind)
    if (read === null) {
      return null
    }
    options.set(name, read.value)
    at += read.used
  }
  return { options, positionals }
}

/** Whether a switch is on. */
export const isOn = (parsed: Parsed, name: string) => parsed.options.get(name) === true

/** An option's value, or undefined when it is not given or is a switch. */
export function textOf(parsed: Parsed, name: string): string | undefined {
  const value = parsed.options.get(name)
  return typeof value === 'string' ? value : undefined
}
