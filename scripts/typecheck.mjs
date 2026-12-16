import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson } from './lib/read-json.mjs'

// TypeScript 7 has no compiler API, so ESLint, editors and mod authors stay on TypeScript 6.
const TSC = join(dirname(fileURLToPath(import.meta.resolve('typescript7/package.json'))), 'bin/tsc')

/**
 * The nearest package.json at or above a directory of the repository.
 * @param {string} dir
 * @returns {string}
 */
function ownerOf(dir) {
  for (let current = dir; current !== '.'; current = dirname(current)) {
    if (existsSync(join(current, 'package.json'))) {
      return join(current, 'package.json')
    }
  }
  return 'package.json'
}

/**
 * The root project and every project whose package has a check-types script.
 * @returns {string[]}
 */
function projects() {
  const configs = execFileSync('git', ['ls-files', ':(glob)**/tsconfig.json'], { encoding: 'utf8' })
    .split('\n')
    .filter((file) => file !== '')
  return configs.filter((config) => {
    const owner = ownerOf(dirname(config))
    /** @type {{ scripts?: Record<string, string> }} */
    const manifest = readJson(owner)
    return owner === 'package.json' || manifest.scripts?.['check-types'] !== undefined
  })
}

// Several checkers per project need more memory than a shared machine has; CI has it to spare.
const threads = (process.env.CI ?? '') === '' ? ['--singleThreaded'] : []
let status = 0
for (const config of projects()) {
  const result = spawnSync(process.execPath, [TSC, '--noEmit', '-p', config, ...threads], { stdio: 'inherit' })
  if (result.status !== 0) {
    process.stdout.write(`FAILED: tsc -p ${config}\n`)
    status = 1
  }
}
process.exit(status)
