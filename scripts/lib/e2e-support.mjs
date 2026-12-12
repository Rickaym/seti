import { mentionsAny, reachOfNames } from './e2e-statements.mjs'

/** @typedef {import('./e2e-statements.mjs').Reach} Reach */

const SPEC = /^e2e\/tests\/([^/]+\.spec\.ts)$/

/**
 * A reach that runs a bare statement counts as the whole file.
 * @param {Reach | null} reach
 * @returns {Reach | null}
 */
const narrowed = (reach) => (reach?.bare === false ? reach : null)

/**
 * Whether a reach adds anything to what an importer was already followed with.
 * @param {Reach | null} done
 * @param {Reach | null} next
 */
function adds(done, next) {
  if (done === null) {
    return false
  }
  if (next === null || (next.bare && !done.bare)) {
    return true
  }
  return [...next.names].some((name) => !done.names.has(name))
}

/**
 * @param {Reach | null} done
 * @param {Reach | null} next
 * @returns {Reach | null}
 */
function joined(done, next) {
  if (done === null || next === null) {
    return null
  }
  return { names: new Set([...done.names, ...next.names]), bare: done.bare || next.bare }
}

/**
 * The spec files that use what a change to a support file reaches: a spec counts when it names a
 * reached declaration, and a helper that names one passes on what it reaches in turn.
 * @param {string} file the changed support file
 * @param {Reach | null} reach null when the whole file counts
 * @param {Map<string, Set<string>>} importers
 * @param {Map<string, string[]>} sources each e2e file's lines
 * @returns {string[]}
 */
export function specsUsing(file, reach, importers, sources) {
  /** @type {Set<string>} */
  const specs = new Set()
  /** @type {Map<string, Reach | null>} */
  const followed = new Map()
  /** @type {[string, Reach | null][]} */
  const queue = [[file, narrowed(reach)]]
  /**
   * @param {string} importer
   * @param {Reach | null} next
   */
  const follow = (importer, next) => {
    const seen = followed.has(importer)
    const done = followed.get(importer) ?? null
    if (seen && !adds(done, next)) {
      return
    }
    const merged = seen ? joined(done, next) : next
    followed.set(importer, merged)
    queue.push([importer, merged])
  }
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    const [current, carried] = item
    for (const importer of importers.get(current) ?? []) {
      const lines = sources.get(importer) ?? []
      if (carried !== null && !mentionsAny(lines, carried.names)) {
        continue
      }
      const spec = SPEC.exec(importer)?.[1]
      if (spec === undefined) {
        follow(importer, carried === null ? null : narrowed(reachOfNames(lines, carried.names)))
      } else {
        specs.add(spec)
      }
    }
  }
  return [...specs]
}
