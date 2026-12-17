import { z } from 'zod'

/** The largest aliases file an agent's terminal loads, in bytes. */
export const TERMINAL_ALIASES_MAX = 16 * 1024

/** How many of the user's folders an agent's terminal shows at most. */
export const TERMINAL_FOLDERS_MAX = 12

const bytes = (text: string) => new TextEncoder().encode(text).length

/**
 * The user's aliases, functions and prompt settings, which only the terminals the user opens in
 * a sandboxed agent load, in bash or zsh. Blank text removes the file.
 */
export const terminalAliasesInput = z.object({
  text: z
    .string()
    .refine(
      (text) => bytes(text) <= TERMINAL_ALIASES_MAX,
      `Aliases are at most ${String(TERMINAL_ALIASES_MAX / 1024)} KB`,
    )
    .refine((text) => !text.includes('\0'), 'Aliases are text without NUL characters'),
})

export type TerminalAliasesInput = z.infer<typeof terminalAliasesInput>

/** A line of the saved text that looks like a credential, by its kind; never the value. */
export interface TerminalAliasesFinding {
  line: number
  kind: string
}

/** The aliases file as it is now, its size in bytes, and what looked like a credential in it. */
export interface TerminalAliases {
  text: string
  size: number
  findings: TerminalAliasesFinding[]
}

/** A host path, absolute or starting with `~/`, without `..`. */
const folderPath = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((value) => value.startsWith('/') || value.startsWith('~/'), 'Give a path that starts with / or ~/')
  .refine((value) => !value.split('/').includes('..'), 'A path cannot step up with ..')
  .refine((value) => !value.includes('\0'), 'A path has no NUL characters')

/** The folders and files of the user's own that agents' terminals show read-only; none at first. */
export const terminalFoldersInput = z.object({
  paths: z
    .array(folderPath)
    .max(TERMINAL_FOLDERS_MAX, `At most ${String(TERMINAL_FOLDERS_MAX)} folders`)
    .refine((paths) => new Set(paths).size === paths.length, 'Each folder once'),
})

export type TerminalFoldersInput = z.infer<typeof terminalFoldersInput>

/** One listed folder: as the user gave it, where the terminal shows it, and what to look at. */
export interface TerminalFolder {
  path: string
  /** Where a terminal in a sandboxed agent shows it, with the home folder as `~`. */
  shown_at: string
  /** Why the terminal leaves it out now, such as a folder an agent was given since; null when shown. */
  problem: string | null
  /** A few paths inside whose names look like keys or credentials, for a warning. */
  secret_names: string[]
}

export interface TerminalFolders {
  folders: TerminalFolder[]
  /** Agents running outside the sandbox, which can already read and write anything the user can. */
  unsandboxed_agents: number
}
