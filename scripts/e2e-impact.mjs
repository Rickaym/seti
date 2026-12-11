import fs from 'node:fs'
import path from 'node:path'
import { decodeMap, encodeMap } from './lib/impact-map.mjs'
import { readJson } from './lib/read-json.mjs'
import { sourcesAt } from './lib/source-map.mjs'

/** Where Vite writes the build before it swaps it in; the maps name sources relative to it. */
const BUILT_AT = 'ui/node_modules/.seti-dist/next/assets'
const UI_SOURCE = /^ui\/src\/.+\.(ts|tsx)$/

const USAGE = `usage:
  node scripts/e2e-impact.mjs resolve <coverage folder> <ui dist folder> <out json>
  node scripts/e2e-impact.mjs merge <commit> <out map> <folder of resolved json>
  node scripts/e2e-impact.mjs globals <map>`

/** A UI file at least this share of specs run selects every spec; e2e-select reads the same. */
const GLOBAL_SHARE = 0.5

/**
 * @param {string} dir
 * @returns {string[]}
 */
function jsonFiles(dir) {
  if (!fs.existsSync(dir)) {
    return []
  }
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((entry) => path.join(dir, entry))
    .filter((file) => file.endsWith('.json') && fs.statSync(file).isFile())
}

/**
 * Offsets per asset per spec, joined across the workers and projects that ran each spec.
 * @param {string} dir
 * @returns {Map<string, Map<string, Set<number>>>}
 */
function recorded(dir) {
  /** @type {Map<string, Map<string, Set<number>>>} */
  const bySpec = new Map()
  for (const file of jsonFiles(dir)) {
    /** @type {{ spec: string, assets: Record<string, number[]> }} */
    const { spec, assets } = readJson(file)
    /** @type {Map<string, Set<number>>} */
    const into = bySpec.get(spec) ?? new Map()
    bySpec.set(spec, into)
    for (const [asset, offsets] of Object.entries(assets)) {
      /** @type {Set<number>} */
      const set = into.get(asset) ?? new Set()
      for (const offset of offsets) {
        set.add(offset)
      }
      into.set(asset, set)
    }
  }
  return bySpec
}

/**
 * The UI source file of every recorded offset in one built asset.
 * @param {string} dist
 * @param {string} asset
 * @param {Set<number>} offsets
 * @returns {Map<number, string>}
 */
function resolveAsset(dist, asset, offsets) {
  const mapFile = path.join(dist, `${asset}.map`)
  if (!fs.existsSync(mapFile)) {
    return new Map()
  }
  /** @type {{ mappings: string, sources: string[] }} */
  const map = readJson(mapFile)
  const found = sourcesAt(fs.readFileSync(path.join(dist, asset), 'utf8'), map, offsets)
  /** @type {Map<number, string>} */
  const files = new Map()
  for (const [offset, source] of found) {
    const file = path.posix.join(BUILT_AT, source)
    if (UI_SOURCE.test(file)) {
      files.set(offset, file)
    }
  }
  return files
}

/**
 * @param {string} rawDir
 * @param {string} dist
 * @param {string} out
 */
function resolve(rawDir, dist, out) {
  const bySpec = recorded(rawDir)
  /** @type {Map<string, Set<number>>} */
  const wanted = new Map()
  for (const assets of bySpec.values()) {
    for (const [asset, offsets] of assets) {
      wanted.set(asset, new Set([...(wanted.get(asset) ?? []), ...offsets]))
    }
  }
  const resolved = new Map([...wanted].map(([asset, offsets]) => [asset, resolveAsset(dist, asset, offsets)]))
  /** @type {Record<string, string[]>} */
  const specs = {}
  for (const [spec, assets] of bySpec) {
    /** @type {Set<string>} */
    const files = new Set()
    for (const [asset, offsets] of assets) {
      const sources = resolved.get(asset)
      for (const offset of offsets) {
        const file = sources?.get(offset)
        if (file !== undefined) {
          files.add(file)
        }
      }
    }
    specs[spec] = [...files].sort((a, b) => a.localeCompare(b))
  }
  const total = new Set(Object.values(specs).flat()).size
  if (bySpec.size > 0 && total === 0) {
    throw new Error(`no recorded function maps into ui/src; is ${BUILT_AT} still where Vite builds?`)
  }
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${JSON.stringify(specs)}\n`)
  console.log(`${String(bySpec.size)} specs ran ${String(total)} UI source files`)
}

/**
 * @param {string} commit
 * @param {string} out
 * @param {string} dir
 */
function merge(commit, out, dir) {
  /** @type {Map<string, Set<string>>} */
  const filesOf = new Map()
  /** @type {Set<string>} */
  const specs = new Set()
  for (const file of jsonFiles(dir)) {
    /** @type {Record<string, string[]>} */
    const resolved = readJson(file)
    for (const [spec, sources] of Object.entries(resolved)) {
      specs.add(spec)
      for (const source of sources) {
        filesOf.set(source, new Set([...(filesOf.get(source) ?? []), spec]))
      }
    }
  }
  if (specs.size === 0) {
    throw new Error(`no resolved coverage under ${dir}`)
  }
  const sorted = [...specs].sort((a, b) => a.localeCompare(b))
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, encodeMap({ commit, builtAt: new Date().toISOString(), specs: sorted, files: filesOf }))
  console.log(`impact map at ${commit}: ${String(sorted.length)} specs, ${String(filesOf.size)} UI source files`)
}

/**
 * Prints the map's global files as Markdown: those at least half the specs run.
 * @param {string} file
 */
function globals(file) {
  const map = decodeMap(fs.readFileSync(file, 'utf8'))
  const limit = GLOBAL_SHARE * map.specs.length
  const rows = [...map.files]
    .filter(([, specs]) => specs.size >= limit)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([source, specs]) => `| \`${source}\` | ${String(specs.size)} |`)
  const share = `${String(rows.length)} of ${String(map.files.size)} UI source files`
  console.log(`\n### Global files\n\n${share} run in at least half of the ${String(map.specs.length)} specs.\n`)
  console.log(['| File | Specs |', '| --- | --- |', ...rows].join('\n'))
}

const [command, ...args] = process.argv.slice(2)
if (command === 'resolve' && args.length === 3) {
  resolve(args[0] ?? '', args[1] ?? '', args[2] ?? '')
} else if (command === 'merge' && args.length === 3) {
  merge(args[0] ?? '', args[1] ?? '', args[2] ?? '')
} else if (command === 'globals' && args.length === 1) {
  globals(args[0] ?? '')
} else {
  console.error(USAGE)
  process.exit(2)
}
