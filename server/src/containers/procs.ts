import fs from 'node:fs'

/** The children of each process this user can see, from /proc. */
async function parents(): Promise<Map<number, number[]>> {
  const children = new Map<number, number[]>()
  for (const entry of await fs.promises.readdir('/proc')) {
    if (!/^\d+$/.test(entry)) {
      continue
    }
    const stat = await fs.promises.readFile(`/proc/${entry}/stat`, 'utf8').catch(() => null)
    if (stat === null) {
      continue
    }
    const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
    children.set(ppid, [...(children.get(ppid) ?? []), Number(entry)])
  }
  return children
}

const commOf = (pid: number) => {
  try {
    return fs.readFileSync(`/proc/${String(pid)}/comm`, 'utf8').trim()
  } catch {
    return null
  }
}

/** The first process named `comm` below `root`, breadth first, or null. */
export async function descendantNamed(root: number, comm: string): Promise<number | null> {
  const children = await parents()
  const todo = [...(children.get(root) ?? [])]
  for (let pid = todo.shift(); pid !== undefined; pid = todo.shift()) {
    if (commOf(pid) === comm) {
      return pid
    }
    todo.push(...(children.get(pid) ?? []))
  }
  return null
}

/** True while `pid` runs and is still the program named `comm`. */
export const runsAs = (pid: number, comm: string) => commOf(pid) === comm
