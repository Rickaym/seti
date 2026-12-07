import path from 'node:path'

/** The path is the folder or lies under it; a parent with a trailing slash holds only itself. */
export const within = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep)

/** The path is the folder or lies under it; a parent with a trailing slash, such as `/`, too. */
export const withinFolder = (child: string, parent: string) =>
  child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`)

/** The path lies under the folder and is not the folder itself. */
export const beneath = (child: string, parent: string) => child.startsWith(`${parent}${path.sep}`)
