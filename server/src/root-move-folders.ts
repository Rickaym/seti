import fs from 'node:fs'

/** A reason an agent cannot move until the user changes something. */
export class Lasting extends Error {}

export const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

/** Why `dir` cannot be renamed as one of the agent's folders, or null when it can. */
function folderProblem(dir: string): string | null {
  const stat = lstat(dir)
  if (stat === undefined) {
    return `${dir} is missing`
  }
  if (stat.isSymbolicLink()) {
    return `${dir} is a symlink`
  }
  if (!stat.isDirectory()) {
    return `${dir} is not a folder`
  }
  const uid = process.getuid?.()
  return uid !== undefined && stat.uid !== uid ? `${dir} belongs to another user` : null
}

/** Throws when a folder is not a plain folder of Seti's user. */
export function requireFolder(dir: string): string {
  const problem = folderProblem(dir)
  if (problem !== null) {
    throw new Lasting(problem)
  }
  return dir
}
