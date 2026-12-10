import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'

/** Deleting yields to the server and agents, and gets a lower best-effort disk priority with it. */
const DELETE_NICE = 10

/**
 * Deletes a folder owned-dirs checked, with `rm -rf` in a child process at a lower priority, so
 * the server's event loop and thread pool stay free; a read-only top is made writable first.
 */
export async function deleteTree(dir: string): Promise<void> {
  const { mode } = await fs.promises.stat(dir)
  if ((mode & 0o200) === 0) {
    await fs.promises.chmod(dir, mode | 0o700)
  }
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- coreutils rm, as the host's PATH names it
  const child = spawn('rm', ['-rf', '--', dir], { stdio: ['ignore', 'ignore', 'pipe'] })
  if (child.pid !== undefined) {
    try {
      os.setPriority(child.pid, DELETE_NICE)
    } catch {
      // A host that refuses a lower priority still deletes, at the default priority.
    }
  }
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-2048)
  })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  if (code !== 0) {
    throw new Error(stderr.trim().split('\n').at(-1) ?? `rm exited with code ${String(code)}`)
  }
}
