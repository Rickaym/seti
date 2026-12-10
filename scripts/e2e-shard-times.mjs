import fs from 'node:fs'
import path from 'node:path'

const OUT = path.join(import.meta.dirname, '..', 'e2e', 'shard-times.json')

/**
 * @param {string} file
 * @returns {[string, number][]}
 */
function timesIn(file) {
  /** @type {unknown} */
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) {
    return []
  }
  return Object.entries(parsed).flatMap(([key, value]) => (typeof value === 'number' ? [[key, value]] : []))
}

/**
 * Seconds per spec file, keyed `<project> <file>`, from every file an e2e shard recorded.
 * @param {string} dir
 * @returns {Map<string, number[]>}
 */
function recorded(dir) {
  /** @type {Map<string, number[]>} */
  const seen = new Map()
  for (const entry of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const file = path.join(dir, entry)
    if (!file.endsWith('.json') || !fs.statSync(file).isFile()) {
      continue
    }
    for (const [key, seconds] of timesIn(file)) {
      seen.set(key, [...(seen.get(key) ?? []), seconds])
    }
  }
  return seen
}

const dir = process.argv[2]
if (dir === undefined) {
  console.error('usage: node scripts/e2e-shard-times.mjs <folder holding the e2e-times artifacts of a CI run>')
  process.exit(2)
}
const seen = recorded(dir)
if (seen.size === 0) {
  console.error(`no recorded times under ${dir}`)
  process.exit(1)
}
const keys = [...seen.keys()].sort((a, b) => (a < b ? -1 : 1))
/** @type {Record<string, number>} */
const times = {}
for (const key of keys) {
  const values = seen.get(key) ?? []
  times[key] = Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
}
fs.writeFileSync(OUT, `${JSON.stringify(times, null, 2)}\n`)
console.log(`wrote ${String(keys.length)} spec times to ${path.relative(process.cwd(), OUT)}`)
