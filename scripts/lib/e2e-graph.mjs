import path from 'node:path'

/** Imports as Prettier writes them: single quotes, one space. */
const IMPORT = /(?:\bfrom |\bimport\(|^import )'([^']+)'/gm
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']

/**
 * The specifiers a module imports, re-exports or loads lazily.
 * @param {string} code
 * @returns {string[]}
 */
function importsOf(code) {
  return [...code.matchAll(IMPORT)].map((match) => match[1] ?? '').filter((spec) => spec !== '')
}

/**
 * The repository path a UI or e2e specifier names, or null for a package.
 * @param {string} from the importing file
 * @param {string} specifier
 * @param {Set<string>} known every file that can be imported
 * @returns {string | null}
 */
function resolveImport(from, specifier, known) {
  const bare = specifier.split('?')[0] ?? ''
  let base
  if (bare.startsWith('@/')) {
    base = `ui/src/${bare.slice(2)}`
  } else if (bare.startsWith('.')) {
    base = path.posix.join(path.posix.dirname(from), bare)
  } else {
    return null
  }
  const stems = base.endsWith('.js') ? [base.slice(0, -3), base] : [base]
  for (const stem of stems) {
    for (const extension of EXTENSIONS) {
      if (known.has(stem + extension)) {
        return stem + extension
      }
    }
  }
  return null
}

/**
 * For each file, the files that import it.
 * @param {Map<string, string>} sources file to code
 * @param {Set<string>} [assets] files that are imported but hold no code, such as styles
 * @returns {Map<string, Set<string>>}
 */
export function importersOf(sources, assets = new Set()) {
  const known = new Set([...sources.keys(), ...assets])
  /** @type {Map<string, Set<string>>} */
  const importers = new Map()
  for (const [file, code] of sources) {
    for (const specifier of importsOf(code)) {
      const target = resolveImport(file, specifier, known)
      if (target !== null && target !== file) {
        importers.set(target, new Set([...(importers.get(target) ?? []), file]))
      }
    }
  }
  return importers
}

/**
 * The files that reach the given one through imports, by distance: direct importers first.
 * @param {string} file
 * @param {Map<string, Set<string>>} importers
 * @returns {string[][]}
 */
export function importerLevels(file, importers) {
  const seen = new Set([file])
  const levels = []
  for (let level = [file]; level.length > 0;) {
    /** @type {string[]} */
    const next = []
    for (const each of level) {
      for (const importer of importers.get(each) ?? []) {
        if (!seen.has(importer)) {
          seen.add(importer)
          next.push(importer)
        }
      }
    }
    if (next.length > 0) {
      levels.push(next)
    }
    level = next
  }
  return levels
}

/**
 * The one-based line numbers each side of a zero-context diff changes.
 * @param {string} diff output of `git diff -U0` for one file
 * @returns {{ before: number[], after: number[] }}
 */
export function changedLines(diff) {
  /** @type {number[]} */
  const before = []
  /** @type {number[]} */
  const after = []
  for (const match of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const span = (start = '0', count = '1') => {
      const first = Number(start)
      return Array.from({ length: Number(count) }, (_, i) => first + i)
    }
    before.push(...span(match[1], match[2]))
    after.push(...span(match[3], match[4]))
  }
  return { before, after }
}
