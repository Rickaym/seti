import fs from 'node:fs'
import path from 'node:path'
import type { CatalogTable } from './db-catalog.js'
import { MIGRATIONS } from './store/schema.js'

/** The folders of the installed build whose string literals are Seti's words. */
const SOURCE_DIRS = ['server/src', 'shared/src', 'mods', 'packages']

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'demo', 'test', 'tests', 'fixtures', 'e2e'])
const SKIPPED_FILE = /(\.test\.tsx?|\.spec\.tsx?|^test-.*\.ts|-fixture\.ts|^demo-.*\.ts|\.d\.ts)$/

/** A quote, a word-shaped token and the same quote, wherever it stands: TS strings and SQL alike. */
const QUOTED = /(['"`])([A-Za-z][A-Za-z0-9_.:-]{0,63})\1/g

const WORD = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/

/** Top-level domains that would make a dotted literal a host name rather than one of Seti's words. */
const HOST_ENDINGS = new Set(
  (
    'com org net io ai dev app co sh me us uk de eu gov edu cloud local internal localhost test example ' +
    'invalid xyz info biz tr ly tv cc jp fr nl ch se fi dk es pl ru br au ca nz gg so'
  ).split(' '),
)

/** Whether a literal could name a host, an address or a port, which a shape never holds. */
function hostLike(token: string): boolean {
  const lower = token.toLowerCase()
  if (lower === 'localhost' || /:\d/.test(lower)) {
    return true
  }
  const labels = lower.split('.')
  if (labels.length < 2) {
    return false
  }
  return HOST_ENDINGS.has(labels.at(-1) ?? '') || labels.every((label) => /^\d+$/.test(label))
}

/** Whether a string is shaped like one of Seti's words: a short token, never a host or address. */
export function wordShaped(value: string): boolean {
  return WORD.test(value) && !hostLike(value)
}

async function sourceFiles(dir: string, found: string[]): Promise<void> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
      await sourceFiles(full, found)
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name) && !SKIPPED_FILE.test(entry.name)) {
      found.push(full)
    }
  }
}

/** Code without its comments, whose examples are prose rather than values Seti writes. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/.*$/gm, '$1')

function addLiterals(text: string, words: Set<string>): void {
  for (const match of withoutComments(text).matchAll(QUOTED)) {
    const token = match[2] ?? ''
    if (wordShaped(token)) {
      words.add(token)
    }
  }
}

/** The string literals of the installed Seti's own code and schema, leaving out tests and demos. */
export async function setiWords(root = path.resolve(import.meta.dirname, '../..')): Promise<Set<string>> {
  const words = new Set<string>()
  const files: string[] = []
  for (const dir of SOURCE_DIRS) {
    await sourceFiles(path.join(root, dir), files)
  }
  for (const file of files) {
    addLiterals(await fs.promises.readFile(file, 'utf8'), words)
  }
  for (const migration of MIGRATIONS) {
    addLiterals(migration.sql, words)
  }
  return words
}

/** Every identifier the migrations and their ledger name, so a table outside Seti's schema shows. */
export function schemaNames(): Set<string> {
  const names = new Set<string>(['schema_migration'])
  for (const migration of MIGRATIONS) {
    for (const match of migration.sql.matchAll(/[a-z_][a-z0-9_]*/g)) {
      names.add(match[0])
    }
  }
  return names
}

/** Last words of the column names of values Seti itself picks from a list, such as a kind. */
const KIND_WORDS = new Set(
  (
    'kind type status state source target actor event runtime mode reason outcome scope behavior ' +
    'preset phase level origin decision tier action category format provider model effort surface ' +
    'role severity result verdict transport engine method policy resource direction filter delivery ' +
    'cause stage verb unit region'
  ).split(' '),
)

/**
 * Whether a column may name its values: one a CHECK limits to literals, or one named like a kind
 * or a status. A name, handle, branch or title never does, even when a value is a common word.
 */
export function namesValues(table: CatalogTable, column: string): boolean {
  const checked = table.checks.some(
    (check) => check.columns.length === 1 && check.columns[0] === column && check.literals.length > 0,
  )
  return checked || KIND_WORDS.has(column.split('_').at(-1) ?? '')
}
