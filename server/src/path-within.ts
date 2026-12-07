import path from 'node:path'

/** The path is the folder or lies under it; a parent with a trailing slash holds only itself. */
export const within = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep)

/** The path is the folder or lies under it; a parent with a trailing slash, such as `/`, too. */
export const withinFolder = (child: string, parent: string) =>
  child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`)

/** The path lies under the folder and is not the folder itself. */
export const beneath = (child: string, parent: string) => child.startsWith(`${parent}${path.sep}`)

/** Folders to test many paths against, each test in time linear in the path's length. */
export interface FolderIndex {
  /** As `withinFolder` against any of the folders. */
  within: (child: string) => boolean
  /** As `withinFolder` against any of the folders other than the path itself. */
  beneath: (child: string) => boolean
}

export function folderIndex(folders: Iterable<string>): FolderIndex {
  const set = new Set(folders)
  const holds = (child: string, self: boolean) => {
    if (self && set.has(child)) {
      return true
    }
    for (let at = child.indexOf(path.sep); at !== -1; at = child.indexOf(path.sep, at + 1)) {
      if (set.has(child.slice(0, at)) || (at + 1 < child.length && set.has(child.slice(0, at + 1)))) {
        return true
      }
    }
    return false
  }
  return { within: (child) => holds(child, true), beneath: (child) => holds(child, false) }
}
