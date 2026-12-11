import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { changedLines, importersOf } from './e2e-graph.mjs'
import { reachOfLines, touchesTopLevel } from './e2e-statements.mjs'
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
 * What a modified file's changed lines reach, judged on both sides of the diff.
 * @param {string} from
 * @param {string} head
 * @param {string} file
 * @returns {{ topLevel: boolean, reach: Change['reach'] }}
 */
function analyse(from, head, file) {
  const { before, after } = changedLines(git('diff', '-U0', `${from}..${head}`, '--', file))
  const old = linesAt(from, file)
  const now = linesAt(head, file)
  if (file.startsWith('ui/src/')) {
    return { topLevel: touchesTopLevel(old, before) || touchesTopLevel(now, after), reach: null }
  }
  const was = reachOfLines(old, before)
  const is = reachOfLines(now, after)
  return { topLevel: false, reach: { names: new Set([...was.names, ...is.names]), bare: was.bare || is.bare } }
}

/**
 * The files changed from one commit to another, each modified UI or e2e module with what its
 * changed lines reach.
 * @param {string} from
 * @param {string} head
 * @returns {Change[]}
 */
function changesFrom(from, head) {
  return git('diff', '--name-status', '--no-renames', `${from}..${head}`)
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [code = 'M', file = ''] = line.split('\t')
      const status = statusOf(code)
      const known = status === 'modified' && CODE.test(file) && /^(ui\/src|e2e\/tests\/support)\//.test(file)
      return { path: file, status, ...(known ? analyse(from, head, file) : { topLevel: false, reach: null }) }
    })
}

/**
 * The files a change makes, from the merge base of the two commits.
 * @param {string} base
 * @param {string} head
 * @returns {Change[]}
 */
export function changesBetween(base, head) {
  return changesFrom(git('merge-base', base, head).trim(), head)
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
 * @returns {{ importers: Map<string, Set<string>>, sources: Map<string, string> }}
 */
function graphOf(files) {
  const code = files.filter((file) => CODE.test(file))
  const sources = new Map(code.map((file) => [file, fs.readFileSync(path.join(ROOT, file), 'utf8')]))
  return { importers: importersOf(sources, new Set(files.filter((file) => !CODE.test(file)))), sources }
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
  const e2e = graphOf(filesUnder(TESTS))
  return {
    map,
    stale,
    drift: map === null || stale !== null ? [] : changesFrom(map.commit, base),
    specs,
    uiImporters: graphOf(filesUnder(path.join(ROOT, 'ui', 'src'))).importers,
    e2eImporters: e2e.importers,
    e2eSources: new Map([...e2e.sources].map(([file, code]) => [file, code.split('\n')])),
    overrides,
    smoke: SMOKE,
    globalShare: GLOBAL_SHARE,
  }
}
