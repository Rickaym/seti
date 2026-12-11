/**
 * @typedef {object} ImpactMap
 * @property {string} commit the commit the instrumented run tested
 * @property {string} builtAt when that run ended, as an ISO time
 * @property {string[]} specs every spec file that recorded coverage, sorted
 * @property {Map<string, Set<string>>} files the spec files that ran each UI source file
 */

/**
 * The map as committed and cached: each source file's specs as a bitset over `specs`, in base64.
 * @param {ImpactMap} map
 * @returns {string}
 */
export function encodeMap(map) {
  const index = new Map(map.specs.map((spec, i) => [spec, i]))
  /** @type {Record<string, string>} */
  const files = {}
  for (const file of [...map.files.keys()].sort((a, b) => a.localeCompare(b))) {
    const bits = Buffer.alloc(Math.ceil(map.specs.length / 8))
    for (const spec of map.files.get(file) ?? []) {
      const i = index.get(spec)
      if (i !== undefined) {
        bits[i >> 3] = (bits[i >> 3] ?? 0) | (1 << (i & 7))
      }
    }
    files[file] = bits.toString('base64')
  }
  const out = { version: 1, commit: map.commit, builtAt: map.builtAt, specs: map.specs, files }
  return `${JSON.stringify(out, null, 2)}\n`
}

/**
 * @typedef {object} RawMap
 * @property {unknown} [version]
 * @property {unknown} [commit]
 * @property {unknown} [builtAt]
 * @property {unknown} [specs]
 * @property {unknown} [files]
 */

/**
 * @param {string} text
 * @returns {ImpactMap}
 */
export function decodeMap(text) {
  /** @type {unknown} */
  const parsed = JSON.parse(text)
  const raw = /** @type {RawMap} */ (parsed)
  if (raw.version !== 1 || typeof raw.commit !== 'string' || typeof raw.builtAt !== 'string') {
    throw new Error('the impact map has no version 1 header')
  }
  if (!Array.isArray(raw.specs) || typeof raw.files !== 'object' || raw.files === null) {
    throw new Error('the impact map has no specs or files')
  }
  const specs = raw.specs.map(String)
  /** @type {Map<string, Set<string>>} */
  const files = new Map()
  for (const [file, encoded] of Object.entries(raw.files)) {
    const bits = Buffer.from(String(encoded), 'base64')
    files.set(file, new Set(specs.filter((_, i) => (((bits[i >> 3] ?? 0) >> (i & 7)) & 1) === 1)))
  }
  return { commit: raw.commit, builtAt: raw.builtAt, specs, files }
}
