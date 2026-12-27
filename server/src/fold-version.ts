import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { errorText } from './error-text.js'

/** Raise it when a migration rewrites stored runtime messages; a change of the code needs none. */
const FOLD_VERSION = 1

const ROOT = path.resolve(import.meta.dirname, '../..')
/** The code that turns a stored message into subtasks, todos and background shells. */
const SOURCES = [
  'server/src/background-shells.ts',
  'server/src/scrub.ts',
  'server/src/subtasks.ts',
  'server/src/todos.ts',
  'shared/src/event-rows.ts',
  'shared/src/events.ts',
  'shared/src/lenient.ts',
  'shared/src/runtimes/acp',
  'shared/src/runtimes/claude',
  'shared/src/runtimes/codex',
  'shared/src/runtimes/stored.ts',
]

/** The files at or below a path, in one order everywhere. */
async function filesOf(source: string): Promise<string[]> {
  const full = path.join(ROOT, source)
  if (source.endsWith('.ts')) {
    return [full]
  }
  const names = await fs.readdir(full)
  return names
    .filter((name) => name.endsWith('.ts'))
    .sort((a, b) => a.localeCompare(b, 'en'))
    .map((name) => path.join(full, name))
}

async function readVersion(): Promise<string> {
  const files = (await Promise.all(SOURCES.map(filesOf))).flat()
  const texts = await Promise.all(files.map(async (file) => fs.readFile(file)))
  const hash = createHash('sha256').update(String(FOLD_VERSION))
  texts.forEach((text) => hash.update(text))
  return hash.digest('hex').slice(0, 16)
}

let version: Promise<string | null> | null = null

/**
 * Names the folding code, so a fold an older or newer Seti saved is never read as today's; null
 * when its sources cannot be read, and then no fold is kept.
 */
export async function foldVersion(): Promise<string | null> {
  version ??= readVersion().catch((e: unknown) => {
    process.stderr.write(`folds: not kept across restarts: ${errorText(e)}\n`)
    return null
  })
  return version
}
