const NAME = String.raw`[A-Za-z][\w.-]{0,39}`

/**
 * A blank: `<name>` not right after another `<` (so `<<EOF>` stays a heredoc), or `{{name}}` not
 * right after `$` (so `${{ secrets.X }}` stays). A backslash just before one keeps it as typed.
 */
const BLANK = new RegExp(String.raw`(\\)?(?:(?<!<)<(${NAME})>|(?<!\$)\{\{\s*(${NAME})\s*\}\})`, 'g')

/** Go template words, so `{{end}}` in `-o go-template=...` stays part of the command. */
const TEMPLATE_WORDS = new Set([
  'end',
  'else',
  'range',
  'if',
  'with',
  'define',
  'template',
  'block',
  'break',
  'continue',
])

/** A piece of a command: `text` as typed and what it `pastes` as, or a blank asking for `blank`. */
export interface CommandPart {
  text: string
  pastes: string
  blank: string | null
}

const nameOf = (angle: string | undefined, braces: string | undefined): string | null => {
  if (angle !== undefined) {
    return angle
  }
  return braces === undefined || TEMPLATE_WORDS.has(braces) ? null : braces
}

/** The command as plain text and blanks, in order; an escaped blank pastes without its backslash. */
export function commandParts(command: string): CommandPart[] {
  const parts: CommandPart[] = []
  let at = 0
  const plain = (text: string, pastes = text) => {
    const last = parts.at(-1)
    if (last?.blank === null) {
      last.text += text
      last.pastes += pastes
    } else if (text !== '') {
      parts.push({ text, pastes, blank: null })
    }
  }
  for (const match of command.matchAll(BLANK)) {
    const [whole, escape, angle, braces] = match
    plain(command.slice(at, match.index))
    const name = nameOf(angle, braces)
    if (escape !== undefined) {
      plain(whole, whole.slice(1))
    } else if (name === null) {
      plain(whole)
    } else {
      parts.push({ text: whole, pastes: whole, blank: name })
    }
    at = match.index + whole.length
  }
  plain(command.slice(at))
  return parts
}

/** The blanks in a command, `<name>` or `{{name}}`, each name once, in the order they appear. */
export function placeholders(command: string): string[] {
  const names = commandParts(command).flatMap((part) => (part.blank === null ? [] : [part.blank]))
  return [...new Set(names)]
}

/** What a part pastes as: a filled blank's value, else the part with any escape undone. */
export function partPastes(part: CommandPart, values: Readonly<Record<string, string>>): string {
  const value = part.blank === null ? undefined : values[part.blank]
  return value === undefined || value === '' ? part.pastes : value
}

/** The command as it pastes: each blank with a value filled in, the rest as typed, escapes undone. */
export function fillPlaceholders(command: string, values: Readonly<Record<string, string>>): string {
  return commandParts(command)
    .map((part) => partPastes(part, values))
    .join('')
}

/** Names whose value is likely a secret, so this device does not remember what was typed. */
export const secretName = (name: string): boolean => /token|pass|secret|key|cred|auth/i.test(name)
