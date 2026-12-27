import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { dirname } from 'node:path'
import { cacheKey, cacheName, changedProjects, outermost, wholeProjects } from './lib/lint-targets.mjs'
import { readJson } from './lib/read-json.mjs'

// Typed linting keeps every project it opens until exit, so each tsconfig gets its own process.
const ESLINT = 'node_modules/eslint/bin/eslint.js'
const HEAP_MB = 4096
// A larger young generation spares V8 from copying short-lived syntax trees again and again.
const YOUNG_MB = 128
const MAX_JOBS = 4
const CACHE_DIR = 'node_modules/.cache/seti-lint'
const BASE = 'origin/main'

/**
 * @typedef {import('./lib/lint-targets.mjs').Project} Project
 */

/**
 * @param {string[]} args
 * @returns {string[]}
 */
function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line !== '')
}

/**
 * @param {string[]} args
 * @returns {string[]}
 */
function gitFiles(args) {
  return git(['ls-files', '--cached', '--others', '--exclude-standard', ...args])
}

/** @returns {string[]} */
function projectDirs() {
  return outermost(gitFiles([':(glob)**/tsconfig.json']).map((file) => dirname(file)))
}

/** @returns {string[]} */
function changedFiles() {
  const [base = BASE] = git(['merge-base', BASE, 'HEAD'])
  const changed = git(['diff', '--name-only', '--diff-filter=d', base])
  const untracked = git(['ls-files', '--others', '--exclude-standard'])
  return [...new Set([...changed, ...untracked])]
}

/** @returns {number} */
function jobCount() {
  const byMemory = Math.floor(totalmem() / ((HEAP_MB + 1024) * 1024 * 1024))
  return Math.max(1, Math.min(MAX_JOBS, availableParallelism(), byMemory))
}

/** @returns {{ path: string, content: string }[]} */
function cacheKeyInputs() {
  /** @type {{ devDependencies?: Record<string, string> }} */
  const manifest = readJson('package.json')
  const versions = Object.keys(manifest.devDependencies ?? {}).map((name) => {
    const path = `node_modules/${name}/package.json`
    return { path, content: existsSync(path) ? readFileSync(path, 'utf8') : '' }
  })
  const sources = gitFiles(['eslint.config.js', 'eslint', ':(glob)**/tsconfig*.json']).map((path) => ({
    path,
    content: readFileSync(path, 'utf8'),
  }))
  return [{ path: 'node', content: process.version }, ...versions, ...sources]
}

/**
 * Local runs reuse results by file content; a new config, plugin or TypeScript drops them all.
 * @returns {(project: Project) => string[]}
 */
function cacheArgs() {
  if ((process.env.CI ?? '') !== '') {
    return () => []
  }
  const key = cacheKey(cacheKeyInputs())
  const keyFile = `${CACHE_DIR}/key`
  if (!existsSync(keyFile) || readFileSync(keyFile, 'utf8') !== key) {
    rmSync(CACHE_DIR, { recursive: true, force: true })
    mkdirSync(CACHE_DIR, { recursive: true })
    writeFileSync(keyFile, key)
  }
  return (project) => [
    '--cache',
    '--cache-strategy',
    'content',
    '--cache-location',
    `${CACHE_DIR}/${cacheName(project.label)}`,
  ]
}

/**
 * Runs ESLint on one project and prints its output in one piece once it ends.
 * @param {Project} project
 * @param {string[]} extra
 * @returns {Promise<number>}
 */
async function eslint(project, extra) {
  const color = process.stdout.isTTY ? ['--color'] : []
  const heap = [`--max-old-space-size=${String(HEAP_MB)}`, `--max-semi-space-size=${String(YOUNG_MB)}`]
  const args = [...heap, ESLINT, ...project.targets, '--max-warnings', '0', ...color]
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...args, ...extra], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    /** @type {Buffer[]} */
    const output = []
    let done = false
    const finish = (/** @type {number} */ status) => {
      if (done) {
        return
      }
      done = true
      process.stdout.write(`${status === 0 ? 'ok' : 'FAILED'}: eslint ${project.label}\n`)
      process.stdout.write(Buffer.concat(output))
      resolve(status)
    }
    child.stdout.on('data', (/** @type {Buffer} */ chunk) => {
      output.push(chunk)
    })
    child.stderr.on('data', (/** @type {Buffer} */ chunk) => {
      output.push(chunk)
    })
    child.on('error', (error) => {
      output.push(Buffer.from(`${error.message}\n`))
      finish(1)
    })
    child.on('close', (code) => {
      finish(code ?? 1)
    })
  })
}

/**
 * @param {Project[]} queue
 * @param {(project: Project) => string[]} extra
 * @param {number[]} statuses
 * @returns {Promise<void>}
 */
async function worker(queue, extra, statuses) {
  for (let project = queue.shift(); project; project = queue.shift()) {
    statuses.push(await eslint(project, extra(project)))
  }
}

const argv = process.argv.slice(2)
const changedOnly = argv.includes('--changed')
const passed = argv.filter((arg) => arg !== '--changed')
const dirs = projectDirs()
const queue = changedOnly ? changedProjects(dirs, changedFiles()) : wholeProjects(dirs, gitFiles([]))
if (queue.length === 0) {
  process.stdout.write(`no changed files to lint against ${BASE}\n`)
  process.exit(0)
}
const cache = cacheArgs()
const extra = (/** @type {Project} */ project) => [
  ...cache(project),
  ...(changedOnly ? ['--no-warn-ignored'] : []),
  ...passed,
]
/** @type {number[]} */
const statuses = []
await Promise.all(
  Array.from({ length: Math.min(jobCount(), queue.length) }, async () => worker(queue, extra, statuses)),
)
process.exit(Math.max(...statuses))
