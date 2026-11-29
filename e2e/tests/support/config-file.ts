import fs from 'node:fs'
import path from 'node:path'
import { paths } from './env.js'

const LOCK_TRIES = 400
const LOCK_WAIT_MS = 25

/** Claude Code's global config, which it rewrites while it runs. */
export const claudeConfigFile = () => path.join(paths.home, '.claude.json')

const readConfig = (): Record<string, unknown> =>
  fs.existsSync(claudeConfigFile())
    ? (JSON.parse(fs.readFileSync(claudeConfigFile(), 'utf8')) as Record<string, unknown>)
    : {}

/**
 * Edits Claude Code's global config as Claude Code and Seti do: under Claude Code's own lock, a
 * directory named after the file plus `.lock`, so a Claude Code process never writes back a copy
 * it read before the edit, and through a rename, so no reader meets a half-written file.
 */
export function editClaudeConfig(edit: (config: Record<string, unknown>) => Record<string, unknown>): void {
  const file = claudeConfigFile()
  const lock = `${file}.lock`
  for (let tries = 0; tries < LOCK_TRIES; tries += 1) {
    try {
      fs.mkdirSync(lock)
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_WAIT_MS)
      continue
    }
    try {
      const temp = `${file}.${String(process.pid)}.tmp`
      fs.writeFileSync(temp, JSON.stringify(edit(readConfig()), null, 2))
      fs.renameSync(temp, file)
    } finally {
      fs.rmSync(lock, { recursive: true, force: true })
    }
    return
  }
  throw new Error('Claude Code held its config lock too long')
}
