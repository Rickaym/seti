import { createHash } from 'node:crypto'

const LINTABLE = /\.(?:[cm]?js|tsx?)$/

/**
 * @typedef {{ label: string, targets: string[], size: number }} Project
 */

/**
 * Keeps the outermost directories, since a project lints every directory below it.
 * @param {string[]} dirs
 * @returns {string[]}
 */
export function outermost(dirs) {
  return dirs.filter((dir) => dir !== '.' && !dirs.some((outer) => dir.startsWith(`${outer}/`)))
}

/**
 * Splits the repository into one project per directory, the root taking what no directory holds.
 * @param {string[]} dirs
 * @param {string[]} files
 * @returns {Project[]}
 */
export function wholeProjects(dirs, files) {
  const sizes = dirs.map((dir) => files.filter((file) => file.startsWith(`${dir}/`)).length)
  const outside = dirs.flatMap((dir) => ['--ignore-pattern', `${dir}/**`])
  const rootSize = files.length - sizes.reduce((a, b) => a + b, 0)
  const root = { label: '.', targets: ['.', ...outside], size: rootSize }
  const nested = dirs.map((dir, index) => ({ label: dir, targets: [dir], size: sizes[index] ?? 0 }))
  return [root, ...nested].sort((a, b) => b.size - a.size)
}

/**
 * Groups the lintable files among `files` by the project that owns them.
 * @param {string[]} dirs
 * @param {string[]} files
 * @returns {Project[]}
 */
export function changedProjects(dirs, files) {
  /** @type {Map<string, string[]>} */
  const groups = new Map()
  for (const file of files.filter((name) => LINTABLE.test(name))) {
    const label = dirs.find((dir) => file.startsWith(`${dir}/`)) ?? '.'
    groups.set(label, [...(groups.get(label) ?? []), file])
  }
  return [...groups].map(([label, targets]) => ({ label, targets, size: targets.length }))
}

/**
 * Names a project's cache file.
 * @param {string} label
 * @returns {string}
 */
export function cacheName(label) {
  return `${label === '.' ? 'root' : label.replaceAll('/', '-')}.json`
}

/**
 * Hashes what can change a verdict on an unchanged file: the config, the rules and the toolchain.
 * @param {{ path: string, content: string }[]} inputs
 * @returns {string}
 */
export function cacheKey(inputs) {
  const hash = createHash('sha256')
  for (const { path, content } of [...inputs].sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(`${path}\0${content}\0`)
  }
  return hash.digest('hex')
}
