import fs from 'node:fs'
import path from 'node:path'
import { changesBetween, context, git, readMap } from './lib/e2e-inputs.mjs'
import { planShards, selectSpecs } from './lib/e2e-select.mjs'
import { readJson } from './lib/read-json.mjs'

/** @typedef {import('./lib/e2e-select.mjs').Selection} Selection */

const ROOT = path.resolve(import.meta.dirname, '..')
const TIMES = path.join(ROOT, 'e2e', 'shard-times.json')
const WEBKIT_SPEC = 'share-render-isolation.spec.ts'
/** Measured spec seconds per shard: about two and a half minutes of tests on two workers. */
const BUDGET = 240
const SETUP_MINUTES = 1.5
const WORKERS = 2
const SLOWDOWN = 1.25

const USAGE = `usage:
  node scripts/ci-select-e2e.mjs <base> <head>         the specs a change can affect
  node scripts/ci-select-e2e.mjs --all <reason>        every spec
  node scripts/ci-select-e2e.mjs --missed <failed folder> <head> [commits]
The impact map is read from SETI_E2E_MAP, else e2e/impact-map.json.`

function mapFile() {
  const given = process.env.SETI_E2E_MAP ?? ''
  return given === '' ? path.join(ROOT, 'e2e', 'impact-map.json') : given
}

/** @returns {Record<string, number>} */
const times = () => readJson(TIMES)

/**
 * @param {string} text
 */
function summary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY ?? ''
  if (file !== '') {
    fs.appendFileSync(file, `${text}\n`)
  } else {
    console.error(text)
  }
}

/**
 * @param {number} seconds
 * @param {number} shards
 */
const minutes = (seconds, shards) => (shards === 0 ? 0 : SETUP_MINUTES + (seconds / shards / WORKERS) * (SLOWDOWN / 60))

/**
 * @param {Selection} selection
 */
function output(selection) {
  const plan = planShards(selection, times(), BUDGET)
  const include = [
    ...Array.from({ length: plan.inline }, (_, i) => ({ shard: i + 1, shards: plan.inline, node: 'inline' })),
    ...Array.from({ length: plan.split }, (_, i) => ({ shard: i + 1, shards: plan.split, node: 'split' })),
  ]
  const lines = [
    `e2e_run=${String(include.length > 0)}`,
    `e2e_all=${String(selection.all)}`,
    `e2e_specs=${selection.all ? '' : selection.specs.join(' ')}`,
    `e2e_matrix=${JSON.stringify({ include: include.length > 0 ? include : [{ shard: 0, shards: 0, node: 'none' }] })}`,
    `e2e_webkit=${String(include.length > 0 && (selection.all || selection.specs.includes(WEBKIT_SPEC)))}`,
  ]
  console.log(lines.join('\n'))
  const expected = Math.max(minutes(plan.seconds.inline, plan.inline), minutes(plan.seconds.split, plan.split))
  return { plan, expected }
}

/**
 * @param {Selection} selection
 * @param {number} total
 */
function report(selection, total) {
  const { plan, expected } = output(selection)
  const head = selection.all
    ? `All ${String(total)} spec files, in ${String(plan.inline)} shards and ${String(plan.split)} split shards.`
    : `${String(selection.specs.length)} of ${String(total)} spec files, in ${String(plan.inline)} shards and ${String(plan.split)} split shards: about ${expected.toFixed(1)} minutes per shard.`
  const rows = selection.reasons.map((each) => {
    const what = each.everything ? '**every spec**' : `${String(each.specs.length)} specs`
    return `| \`${each.file}\` | ${each.rule} | ${what} |`
  })
  summary(
    [
      '## Browser specs for this change',
      '',
      head,
      '',
      '| Changed | Rule | Selects |',
      '| --- | --- | --- |',
      ...rows,
    ].join('\n'),
  )
  if (!selection.all) {
    summary(`\n<details><summary>Selected specs</summary>\n\n${selection.specs.join('\n')}\n\n</details>\n`)
  }
}

/**
 * @param {string} base
 * @param {string} head
 */
function select(base, head) {
  const map = readMap(mapFile())
  const changes = changesBetween(base, head)
  const inputs = { ...context(map, base), changes }
  if (map !== null) {
    summary(`Impact map built at \`${map.commit.slice(0, 9)}\` on ${map.builtAt}.`)
  }
  report(selectSpecs(inputs), inputs.specs.length)
}

/**
 * @param {string} why
 */
function all(why) {
  const specs = fs.readdirSync(path.join(ROOT, 'e2e', 'tests')).filter((name) => name.endsWith('.spec.ts'))
  report({ all: true, specs, reasons: [{ file: '(run)', rule: why, specs: [], everything: true }] }, specs.length)
}

/**
 * For each spec that failed on main, which recent commits' selections would have run it.
 * @param {string} dir
 * @param {string} head
 * @param {number} count
 */
function missed(dir, head, count) {
  const failed = new Set(
    fs
      .readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((entry) => entry.endsWith('.json'))
      .flatMap((entry) => /** @type {string[]} */ (readJson(path.join(dir, entry)))),
  )
  if (failed.size === 0) {
    summary('## Failed specs against the selection\n\nNo spec failed; a job failed outside the tests.')
    return
  }
  const commits = git('rev-list', '--first-parent', `--max-count=${String(count)}`, head)
    .trim()
    .split('\n')
  const shared = context(readMap(mapFile()), head)
  const picked = commits.map((commit) => {
    const changes = changesBetween(`${commit}^`, commit)
    return { commit, changes, selection: selectSpecs({ ...shared, changes }) }
  })
  const rows = [...failed]
    .sort((a, b) => a.localeCompare(b))
    .map((spec) => {
      const by = picked.filter(({ selection }) => selection.all || selection.specs.includes(spec))
      if (by.length > 0) {
        return `| \`${spec}\` | selected by ${by.map(({ commit }) => commit.slice(0, 9)).join(', ')} |`
      }
      const ui = [...new Set(picked.flatMap(({ changes }) => changes.map((each) => each.path)))]
        .filter((file) => file.startsWith('ui/src/'))
        .slice(0, 6)
      const files = ui.map((file) => JSON.stringify(file)).join(', ')
      const example = JSON.stringify({ [ui[0] ?? '<file>']: [spec] })
      const none = `**selected by none of the last ${String(commits.length)} commits**: the impact map missed a dependency`
      return `| \`${spec}\` | ${none}. Once the culprit is known, add it to \`e2e/impact-overrides.json\` as \`${example}\`. UI files changed: ${files} |`
    })
  summary(['## Failed specs against the selection', '', '| Spec | Selection |', '| --- | --- |', ...rows].join('\n'))
}

const args = process.argv.slice(2)
if (args[0] === '--all' && args.length === 2) {
  all(args[1] ?? '')
} else if (args[0] === '--missed' && (args.length === 3 || args.length === 4)) {
  missed(args[1] ?? '', args[2] ?? '', Number(args[3] ?? 20))
} else if (args.length === 2 && !(args[0] ?? '').startsWith('--')) {
  select(args[0] ?? '', args[1] ?? '')
} else {
  console.error(USAGE)
  process.exit(2)
}
