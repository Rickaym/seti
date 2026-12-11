import fs from 'node:fs'

/**
 * A JSON file read as the type the caller names; callers read only files CI or the repo wrote.
 * @template T
 * @param {string} file
 * @returns {T}
 */
export function readJson(file) {
  /** @type {unknown} */
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  return /** @type {T} */ (parsed)
}
