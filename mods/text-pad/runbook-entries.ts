/** One saved command with an optional title and tags; `secret` when the scan found a credential. */
export interface RunbookEntry {
  id: string
  title: string
  command: string
  tags: string[]
  secret: boolean
  /** The command with each credential hidden, shown in the list until the row is picked. */
  masked: string | null
  updatedAt: string
}

/** What the user or the EA sends for one entry. */
export interface RunbookDraft {
  title: string
  command: string
  tags: string[]
}

export const RUNBOOK_LIMITS = { command: 4000, title: 120, tags: 8, tag: 32, perAdd: 200, bytes: 60_000 }

const TAG = /^[a-z0-9][a-z0-9._-]*$/

/** The command as it pastes: Unix line ends, no blank lines around it, no trailing spaces. */
export function cleanCommand(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
  const first = lines.findIndex((line) => line !== '')
  const last = lines.findLastIndex((line) => line !== '')
  return first === -1 ? '' : lines.slice(first, last + 1).join('\n')
}

/** Tags from a list or from text split by commas or spaces: lowercase, no `#`, each once. */
export function tagsOf(value: unknown): string[] {
  const listed: unknown[] = Array.isArray(value) ? value : []
  const parts = typeof value === 'string' ? value.split(/[\s,]+/) : listed
  const tags = parts
    .filter((part): part is string => typeof part === 'string')
    .map((part) => part.trim().replace(/^#+/, '').toLowerCase())
    .filter((part) => part !== '')
  return [...new Set(tags)]
}

const field = (body: object, name: string): unknown => (body as Record<string, unknown>)[name]

const tooLong = (tags: readonly string[]) => tags.length > RUNBOOK_LIMITS.tags

/** Why a draft is not a valid entry, in a line the user or the EA can act on. */
export class DraftError extends Error {}

/** A draft from what a device or the EA sent; throws DraftError saying what is wrong with it. */
export function draftOf(value: unknown): RunbookDraft {
  if (typeof value !== 'object' || value === null) {
    throw new DraftError('Send an entry as { "command": "...", "title": "...", "tags": [] }')
  }
  const command = field(value, 'command')
  const title = field(value, 'title') ?? ''
  if (typeof command !== 'string' || typeof title !== 'string') {
    throw new DraftError('The command and the title are text')
  }
  const draft = { command: cleanCommand(command), title: title.trim(), tags: tagsOf(field(value, 'tags')) }
  if (draft.command === '') {
    throw new DraftError('Give the command to keep')
  }
  if (draft.command.length > RUNBOOK_LIMITS.command || draft.title.length > RUNBOOK_LIMITS.title) {
    const { command: most, title: titleMost } = RUNBOOK_LIMITS
    throw new DraftError(`A command holds at most ${String(most)} characters and a title ${String(titleMost)}`)
  }
  if (tooLong(draft.tags) || draft.tags.some((tag) => tag.length > RUNBOOK_LIMITS.tag || !TAG.test(tag))) {
    throw new DraftError(`Use at most ${String(RUNBOOK_LIMITS.tags)} tags of letters, digits, dots, - and _`)
  }
  return draft
}

/** The entries a device stored, keeping only well-formed ones. */
export function storedEntries(value: unknown): RunbookEntry[] {
  return Array.isArray(value) ? value.filter(isEntry) : []
}

function isEntry(value: unknown): value is RunbookEntry {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const entry = value as Partial<RunbookEntry>
  return typeof entry.id === 'string' && typeof entry.command === 'string' && Array.isArray(entry.tags)
}

/** The runbook as plain text, each entry under its title as a comment, which import reads back. */
export function runbookText(entries: readonly RunbookEntry[]): string {
  return entries
    .map((entry) => {
      const tags = entry.tags.length === 0 ? [] : [`# tags: ${entry.tags.join(', ')}`]
      return [...(entry.title === '' ? [] : [`# ${entry.title}`]), ...tags, entry.command].join('\n')
    })
    .join('\n\n')
}
