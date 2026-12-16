import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const LINT_CACHE = 'node_modules/.cache/seti-lint'
const BASE = 'origin/main'

/**
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string}
 */
function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
}

/**
 * One seed per repository, outside every worktree so none of them can write to it.
 * @param {string} root
 * @returns {string}
 */
function seedDir(root) {
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const xdg = process.env.XDG_CACHE_HOME ?? ''
  const cache = xdg === '' ? join(homedir(), '.cache') : xdg
  return join(cache, 'seti-seed', createHash('sha256').update(common).digest('hex').slice(0, 12))
}

/**
 * @param {string} cwd
 * @param {string[]} args
 * @returns {boolean}
 */
function pnpm(cwd, args) {
  try {
    execFileSync('pnpm', args, { cwd, stdio: 'inherit' })
    return true
  } catch {
    return false
  }
}

/**
 * Moves the seed to the newest origin/main and checks it, which leaves its caches warm.
 * @param {string} root
 * @param {string} seed
 * @returns {void}
 */
function refresh(root, seed) {
  git(root, ['fetch', '--quiet', 'origin', 'main'])
  if (existsSync(seed)) {
    git(seed, ['checkout', '--quiet', '--detach', BASE])
  } else {
    mkdirSync(dirname(seed), { recursive: true })
    git(root, ['worktree', 'add', '--quiet', '--detach', seed, BASE])
  }
  const typed = pnpm(seed, ['install', '--frozen-lockfile']) && pnpm(seed, ['typecheck'])
  const linted = pnpm(seed, ['lint'])
  process.stdout.write(`seed at ${git(seed, ['rev-parse', '--short', 'HEAD'])}: ${seed}\n`)
  if (!typed || !linted) {
    process.stdout.write('the seed has errors on main; its caches still hold what passed\n')
  }
}

/**
 * Copies the seed's tsbuildinfo files that this worktree lacks.
 * @param {string} root
 * @param {string} seed
 * @returns {number}
 */
function copyBuildInfo(root, seed) {
  let copied = 0
  for (const config of git(seed, ['ls-files', ':(glob)**/tsconfig.json']).split('\n')) {
    const info = join(dirname(config), 'tsconfig.tsbuildinfo')
    if (existsSync(join(seed, info)) && !existsSync(join(root, info)) && existsSync(join(root, config))) {
      copyFileSync(join(seed, info), join(root, info))
      copied += 1
    }
  }
  return copied
}

/**
 * Copies the seed's ESLint cache when this worktree has none; it names files by absolute path.
 * @param {string} root
 * @param {string} seed
 * @returns {number}
 */
function copyLintCache(root, seed) {
  const from = join(seed, LINT_CACHE)
  const to = join(root, LINT_CACHE)
  if (!existsSync(from) || existsSync(to)) {
    return 0
  }
  const quoted = (/** @type {string} */ path) => JSON.stringify(`${path}/`).slice(0, -1)
  mkdirSync(to, { recursive: true })
  const files = readdirSync(from)
  for (const file of files) {
    const content = readFileSync(join(from, file), 'utf8')
    writeFileSync(join(to, file), content.replaceAll(quoted(seed), quoted(root)))
  }
  return files.length
}

const root = git(process.cwd(), ['rev-parse', '--show-toplevel'])
const seed = seedDir(root)
if (process.argv[2] === 'refresh') {
  refresh(root, seed)
} else if (existsSync(join(seed, 'node_modules'))) {
  const infos = copyBuildInfo(root, seed)
  const lint = copyLintCache(root, seed)
  const at = git(seed, ['rev-parse', '--short', 'HEAD'])
  process.stdout.write(`seeded from ${at}: ${String(infos)} tsbuildinfo, ${String(lint)} lint cache files\n`)
} else {
  process.stdout.write('no seed yet: run `pnpm seed refresh` once, then `pnpm seed` in each new worktree\n')
}
