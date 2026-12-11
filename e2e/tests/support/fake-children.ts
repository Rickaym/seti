import fs from 'node:fs'

/** Ends the direct children of a placeholder process, such as the shells a fake turn started. */
export function stopChildren(pid: number | undefined): void {
  if (pid === undefined) {
    return
  }
  let children = ''
  try {
    children = fs.readFileSync(`/proc/${String(pid)}/task/${String(pid)}/children`, 'utf8')
  } catch {
    return
  }
  for (const child of children.split(' ').filter((word) => word !== '')) {
    try {
      process.kill(Number(child), 'SIGTERM')
    } catch {
      // Already gone.
    }
  }
}
