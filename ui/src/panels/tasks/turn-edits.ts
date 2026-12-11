import type { EditedFile, TurnEdits } from '@seti/shared'
import { createContext } from 'react'

/** Opens the agent's Diff tab, on a file the agent named when given; absent where there is none. */
export const DiffOpenerContext = createContext<((path: string | null) => void) | null>(null)

/** The paths without the folders they all share, or a lone path's last three parts. */
export function shownPaths(files: readonly EditedFile[]): string[] {
  const parts = files.map((file) => file.path.split('/'))
  if (parts.length === 1) {
    return parts.map((each) => each.filter(Boolean).slice(-3).join('/'))
  }
  const [first = []] = parts
  let shared = 0
  while (
    shared < first.length - 1 &&
    parts.every((each) => each.length - 1 > shared && each[shared] === first[shared])
  ) {
    shared++
  }
  return parts.map((each) => each.slice(shared).join('/'))
}

const sameFile = (a: EditedFile, b: EditedFile | undefined) =>
  a.path === b?.path && a.status === b.status && a.added === b.added && a.removed === b.removed

/** Whether two summaries say the same, so a row recomputed with equal edits skips its render. */
export function sameEdits(a: TurnEdits | undefined, b: TurnEdits | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a === b
  }
  return a.files.length === b.files.length && a.files.every((file, at) => sameFile(file, b.files[at]))
}
