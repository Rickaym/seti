import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { EVALS_DIR } from './case.js'
import type { Usage } from './drive.js'

/** One finished run of a case. */
export interface RunRow {
  case: string
  kind: 'scored' | 'guard'
  held_out: boolean
  pass: boolean
  why: string
  calls: number
  requests: number
  usage: Usage
  minutes: number
}

export interface Results {
  at: string
  commit: string
  /** Whether files differed from that commit, as while a wording is being tried. */
  dirty: boolean
  model: string
  claude_code: string
  runs: RunRow[]
}

const git = (...args: string[]) =>
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the git of the person's own PATH
  execFileSync('git', args, { cwd: EVALS_DIR, encoding: 'utf8' }).trim()

export const newResults = (model: string): Results => ({
  at: new Date().toISOString(),
  commit: git('rev-parse', '--short=9', 'HEAD'),
  dirty: git('status', '--porcelain') !== '',
  model,
  claude_code: '',
  runs: [],
})

export function saveResults(results: Results): string {
  const dir = path.join(EVALS_DIR, 'results')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, `${results.at.replaceAll(':', '-').slice(0, 19)}.json`)
  fs.writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`, { mode: 0o600 })
  return file
}

export const readResults = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Results

export const tokensOf = (usage: Usage) => usage.input + usage.cacheRead + usage.cacheWrite + usage.output

const Z = 1.96

/** The 95% Wilson interval of a pass rate, which stays honest at five runs. */
function interval(passes: number, runs: number): [number, number] {
  if (runs === 0) {
    return [0, 1]
  }
  const rate = passes / runs
  const base = 1 + Z ** 2 / runs
  const middle = rate + Z ** 2 / (2 * runs)
  const spread = Z * Math.sqrt((rate * (1 - rate)) / runs + Z ** 2 / (4 * runs ** 2))
  return [Math.max(0, (middle - spread) / base), Math.min(1, (middle + spread) / base)]
}

const percent = (value: number) => `${String(Math.round(value * 100))}%`
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

function lineOf(name: string, runs: readonly RunRow[], reasons: boolean): string {
  const passes = runs.filter((row) => row.pass).length
  const [low, high] = interval(passes, runs.length)
  const tokens = Math.round(mean(runs.map((row) => tokensOf(row.usage))) / 1000)
  const why = [...new Set(runs.filter((row) => !row.pass).map((row) => row.why))]
  return [
    name.padEnd(24),
    `${String(passes)}/${String(runs.length)}`.padEnd(6),
    `${percent(low)}-${percent(high)}`.padEnd(9),
    `${String(Math.round(mean(runs.map((row) => row.calls))))} calls`.padEnd(10),
    `${String(tokens)}k tokens`.padEnd(13),
    `${mean(runs.map((row) => row.minutes)).toFixed(1)} min`,
    ...(reasons && why.length > 0 ? [`\n    ${why.join('\n    ')}`] : []),
  ].join(' ')
}

/** One line per case, and one for the held-out cases together, which never says which failed. */
export function table(results: Results): string {
  const open = results.runs.filter((row) => !row.held_out)
  const hidden = results.runs.filter((row) => row.held_out)
  const names = [...new Set(open.map((row) => row.case))]
  return [
    ...names.map((name) =>
      lineOf(
        name,
        open.filter((row) => row.case === name),
        true,
      ),
    ),
    ...(hidden.length === 0 ? [] : [lineOf('held out, together', hidden, false)]),
  ].join('\n')
}

/** Each case's passes in two results, and whether their intervals still overlap. */
export function compare(before: Results, after: Results): string {
  const rows = (results: Results, name: string) => results.runs.filter((row) => row.case === name)
  const groups = (results: Results) => [...new Set(results.runs.map((row) => (row.held_out ? 'held out' : row.case)))]
  const pick = (results: Results, name: string) =>
    name === 'held out' ? results.runs.filter((row) => row.held_out) : rows(results, name)
  return groups(before)
    .filter((name) => groups(after).includes(name))
    .map((name) => {
      const [a, b] = [pick(before, name), pick(after, name)]
      const [x, y] = [a.filter((row) => row.pass).length, b.filter((row) => row.pass).length]
      const [low, high] = [interval(x, a.length), interval(y, b.length)]
      const apart = low[1] < high[0] || high[1] < low[0]
      return `${name.padEnd(24)} ${String(x)}/${String(a.length)} -> ${String(y)}/${String(b.length)}  ${apart ? 'clear change' : 'within noise'}`
    })
    .join('\n')
}
