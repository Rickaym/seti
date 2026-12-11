import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { changedLines, importersOf, touchesTopLevel } from './e2e-graph.mjs'
import { decodeMap } from './impact-map.mjs'
import { readJson } from './read-json.mjs'

/** @typedef {import('./e2e-select.mjs').Change} Change */
/** @typedef {import('./e2e-select.mjs').Inputs} Inputs */
/** @typedef {import('./impact-map.mjs').ImpactMap} ImpactMap */

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const TESTS = path.join(ROOT, 'e2e', 'tests')
const OVERRIDES = path.join(ROOT, 'e2e', 'impact-overrides.json')

/** A map older than this, in days or in commits behind the base, selects everything. */
const MAX_AGE_DAYS = 4
const MAX_COMMITS = 300

/** Start the app, sign in, open and start an agent, send, answer a request, open Settings. */
const SMOKE = [
  'passkeys.spec.ts',
  'calm-frame.spec.ts',
  'calm-frame.phone.spec.ts',
  'calm-start.spec.ts',
  'calm-chat.spec.ts',
  'calm-chat.phone.spec.ts',
  'calm-requests.spec.ts',
  'calm-settings.spec.ts',
]

const GLOBAL_SHARE = 0.5
const CODE = /\.(ts|tsx)$/

/**
 * @param {string[]} args
 * @returns {string}
 */
export function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
}

/**
 * @param {string} rev
 * @param {string} file
 * @returns {string[]}
 */
function linesAt(rev, file) {
  try {
    return git('show', `${rev}:${file}`).split('\n')
  } catch {
    return []
  }
}

/**
 * @param {string} code a status letter of `git diff --name-status`
 * @returns {Change['status']}
 */
function statusOf(code) {
  if (code.startsWith('A')) {
    return 'added'
  }
  return code.startsWith('D') ? 'deleted' : 'modified'
}

/**
 * The files a diff changes, each marked when it changes top-level code of a UI module.
 * @param {string} base
 * @param {string} head
 * @returns {Change[]}
 */
export function changesBetween(base, head) {
  const from = git('merge-base', base, head).trim()
  return git('diff', '--name-status', '--no-renames', `${from}..${head}`)
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [code = 'M', file = ''] = line.split('\t')
      const status = statusOf(code)
      let topLevel = false
      if (status === 'modified' && file.startsWith('ui/src/') && CODE.test(file)) {
        const { before, after } = changedLines(git('diff', '-U0', `${from}..${head}`, '--', file))
        topLevel = touchesTopLevel(linesAt(from, file), before) || touchesTopLevel(linesAt(head, file), after)
      }
      return { path: file, status, topLevel }
    })
}

/**
 * Every file under a folder of the working tree, as repository paths.
 * @param {string} dir
 * @returns {string[]}
 */
function filesUnder(dir) {
  if (!fs.existsSync(dir)) {
    return []
  }
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((entry) => path.relative(ROOT, path.join(dir, entry)).split(path.sep).join('/'))
    .filter((file) => fs.statSync(path.join(ROOT, file)).isFile())
}

/**
 * @param {string[]} files
 * @returns {Map<string, Set<string>>}
 */
function graphOf(files) {
  const code = files.filter((file) => CODE.test(file))
  const sources = new Map(code.map((file) => [file, fs.readFileSync(path.join(ROOT, file), 'utf8')]))
  return importersOf(sources, new Set(files.filter((file) => !CODE.test(file))))
}

/**
 * Why the map cannot be trusted for this base, or null.
 * @param {ImpactMap} map
 * @param {string} base
 * @param {Date} now
 * @returns {string | null}
 */
function staleness(map, base, now) {
  const days = (now.getTime() - Date.parse(map.builtAt)) / 86_400_000
  if (Number.isNaN(days) || days > MAX_AGE_DAYS) {
    return `the impact map is ${days.toFixed(1)} days old (most ${String(MAX_AGE_DAYS)})`
  }
  let behind
  try {
    behind = Number(git('rev-list', '--count', `${map.commit}..${base}`).trim())
  } catch {
    return `the impact map's commit ${map.commit.slice(0, 9)} is not in this clone`
  }
  if (behind > MAX_COMMITS) {
    return `the impact map is ${String(behind)} commits behind the base (most ${String(MAX_COMMITS)})`
  }
  return null
}

/**
 * @param {ImpactMap} map
 * @param {string} base
 * @returns {Set<string>} the files that changed between the map's commit and the base
 */
function driftSince(map, base) {
  const names = git('diff', '--name-only', '--no-renames', map.commit, base)
  return new Set(names.split('\n').filter((line) => line !== ''))
}

/**
 * @param {string} file
 * @returns {ImpactMap | null}
 */
export function readMap(file) {
  try {
    return decodeMap(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Everything the selection reads besides the changes: the map, the specs on disk and both import
 * graphs, from the working tree.
 * @param {ImpactMap | null} map
 * @param {string} base
 * @returns {Omit<Inputs, 'changes'>}
 */
export function context(map, base) {
  const specs = fs.readdirSync(TESTS).filter((name) => name.endsWith('.spec.ts'))
  /** @type {Record<string, string[]>} */
  const overrides = fs.existsSync(OVERRIDES) ? readJson(OVERRIDES) : {}
  const stale = map === null ? 'no impact map could be read' : staleness(map, base, new Date())
  return {
    map,
    stale,
    drift: map === null || stale !== null ? new Set() : driftSince(map, base),
    specs,
    uiImporters: graphOf(filesUnder(path.join(ROOT, 'ui', 'src'))),
    e2eImporters: graphOf(filesUnder(TESTS)),
    overrides,
    smoke: SMOKE,
    globalShare: GLOBAL_SHARE,
  }
}
