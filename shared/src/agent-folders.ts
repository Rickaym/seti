import { z } from 'zod'
import { plainLine } from './plain-line.js'

/** The most characters one folder name takes. */
export const FOLDER_NAME_MAX = 32
/** A folder may hold folders, which hold none: "Customers/Acme" at most. */
export const FOLDER_DEPTH = 2

const SEPARATOR = '/'

/**
 * A folder path as an agent stores it: each name one plain line, trimmed, joined by `/`; or why
 * the path breaks a rule. Case is kept; `folderKey` compares paths.
 */
export function cleanFolderPath(raw: string): { path: string } | { error: string } {
  const line = plainLine(raw, Number.MAX_SAFE_INTEGER)
  if (line === '') {
    return { error: 'Name the folder' }
  }
  if (line.startsWith(SEPARATOR) || line.endsWith(SEPARATOR)) {
    return { error: 'A folder path neither starts nor ends with /' }
  }
  const names = line.split(SEPARATOR).map((name) => name.trim())
  if (names.length > FOLDER_DEPTH) {
    return { error: `Folders go ${String(FOLDER_DEPTH)} levels deep at most, such as Customers/Acme` }
  }
  if (names.some((name) => name === '')) {
    return { error: 'Name each folder in the path' }
  }
  if (names.some((name) => name.length > FOLDER_NAME_MAX)) {
    return { error: `Keep each folder name to ${String(FOLDER_NAME_MAX)} characters` }
  }
  return { path: names.join(SEPARATOR) }
}

/** A folder path from a request, cleaned, or a 400 saying which rule it breaks. */
export const agentFolder = z
  .string()
  .max(200)
  .transform((raw, ctx) => {
    const cleaned = cleanFolderPath(raw)
    if ('error' in cleaned) {
      ctx.addIssue({ code: 'custom', message: cleaned.error })
      return z.NEVER
    }
    return cleaned.path
  })

/** What compares two folder paths, which ignores case. */
export const folderKey = (path: string): string => path.toLowerCase()

/** The folder's names from the top, such as ["Customers", "Acme"]. */
export const folderNames = (path: string): string[] => path.split(SEPARATOR)

/** Renames one folder of the workspace; its folders and their agents go along. */
export const folderRenameInput = z.object({ from: agentFolder, to: agentFolder })

export interface FolderRenameResult {
  /** The agents whose folder changed, archived ones included. */
  moved: number
}

/**
 * The path a folder rename gives `path`: `to` in place of `from` or of the start it names;
 * null when the rename does not reach `path`.
 */
export function renamedFolder(path: string, from: string, to: string): string | null {
  const names = folderNames(path)
  const head = folderNames(from)
  const reaches = head.every((name, at) => folderKey(name) === folderKey(names[at] ?? ''))
  return reaches ? [to, ...names.slice(head.length)].join(SEPARATOR) : null
}
