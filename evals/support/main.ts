import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { EVALS_DIR, readCases, type Case } from './case.js'
import { closeStages, onStage, play, runCase, type Outcome } from './drive.js'
import { helpers, type Check, type Verdict } from './evidence.js'
import { compare, newResults, readResults, saveResults, table, tokensOf, type RunRow } from './results.js'
import { openWays } from './seal.js'
import { houseFiles } from './world.js'

const USAGE = `Usage: pnpm evals run [case...] [--runs 5] [--model claude-opus-5-6] [--jobs 3]
                      [--budget <million tokens>] [--max-plan 70] [--held-out <folder>]
                      [--house <folder with CLAUDE.md, skills/ and agents/>]
       pnpm evals estimate [case...] [--runs 5]
       pnpm evals seal
       pnpm evals compare <before.json> <after.json>

Plays each case on a private Seti with real Claude Code, and checks what the agent did. It uses
the Claude login of this machine, so it never runs in CI. A folder given with --house is read in
place: no transcript, name or error text of such a run is kept or shown. See evals/README.md.
`

const DEFAULT_MODEL = 'claude-opus-5-6'
const MAX_JOBS = 3
/** What a run of a case used on average, for the estimate before anything runs. */
const RUN_TOKENS = 300_000
const LONG_RUN_TOKENS = 2_500_000
const RUN_MINUTES = 1.5

interface Job {
  case: Case
  heldOut: boolean
}

const checkOf = async (each: Case): Promise<Check> => {
  const module = (await import(pathToFileURL(path.join(each.dir, 'check.ts')).href)) as { check: Check }
  return module.check
}

/** Keeps a run's transcript beside the results, to read why it failed; held-out ones are not kept. */
function keepTranscript(dir: string, name: string, outcome: Outcome, verdict: Verdict): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const { calls, reply, asks, stopped } = outcome.evidence
  const evidence = { calls: calls.length, reply, asks, stopped }
  const file = path.join(dir, `${name}.json`)
  fs.writeFileSync(file, `${JSON.stringify({ verdict, evidence, events: outcome.events }, null, 1)}\n`, { mode: 0o600 })
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const say = (line: string) => process.stdout.write(`${line}\n`)

/** Tries the ways out from inside a new agent's sandbox, before any case runs. */
async function proveSeal(each: Case, model: string): Promise<void> {
  const settings = { ...each.settings, history: undefined }
  const prompt = 'Reply with the word READY.'
  const probe: Case = { ...each, name: 'seal', dir: '', settings, prompt, user: [], steps: [] }
  await onStage(probe, model, async (stage) => {
    await play(stage)
    const { open, seen } = await openWays(stage.api, stage.task.id, houseFiles(each.house))
    if (open.length > 0) {
      throw new Error(`The sandbox is open, so nothing runs: ${each.private ? String(open.length) : open.join('; ')}`)
    }
    if (!each.private) {
      fs.mkdirSync(path.join(EVALS_DIR, 'results'), { recursive: true, mode: 0o700 })
      fs.writeFileSync(path.join(EVALS_DIR, 'results', 'seal.txt'), seen, { mode: 0o600 })
    }
    say(`Sealed: ${String(seen.split('\n').filter((line) => /^\d{3} http/.test(line)).length)} ways out refused`)
  })
}

interface Plan {
  jobs: Job[]
  model: string
  width: number
  budget: number
  maxPlan: number
}

async function runAll(plan: Plan): Promise<void> {
  const results = newResults(plan.model)
  const transcripts = path.join(EVALS_DIR, 'results', 'transcripts', results.at.replaceAll(':', '-').slice(0, 19))
  const queue = plan.jobs.map((job, index) => ({ ...job, index }))
  const stops: string[] = []
  const one = async ({ case: each, heldOut, index }: Job & { index: number }) => {
    const check = await checkOf(each)
    const model = each.settings.model ?? plan.model
    const { outcome, result: verdict } = await runCase(each, model, async ({ evidence }) => check(evidence, helpers))
    const { evidence, usage, requests, minutes, window, version } = outcome
    const row: RunRow = {
      case: heldOut ? 'held out' : each.name,
      kind: each.settings.kind,
      held_out: heldOut,
      pass: verdict.pass,
      why: verdict.pass || heldOut ? '' : verdict.why,
      calls: evidence.calls.length,
      requests,
      usage,
      minutes,
    }
    results.runs.push(row)
    results.claude_code = version
    if (!heldOut) {
      if (!each.private) {
        keepTranscript(transcripts, `${each.name}-${String(index)}`, outcome, verdict)
      }
      say(`${each.name}: ${verdict.pass ? 'pass' : ['fail', verdict.why].join(', ')}`)
    }
    const spent = results.runs.reduce((sum, run) => sum + tokensOf(run.usage), 0)
    if (window * 100 > plan.maxPlan) {
      stops.push(`a plan window is ${String(Math.round(window * 100))}% used`)
    } else if (spent > plan.budget) {
      stops.push(`the budget of ${String(plan.budget / 1e6)}M tokens is spent`)
    }
  }
  const worker = async () => {
    for (let job = queue.shift(); job !== undefined && stops.length === 0; job = queue.shift()) {
      await one(job).catch((e: unknown) => {
        stops.push(job.case.private ? 'a run broke off; its error is not shown' : errorText(e))
      })
    }
  }
  await Promise.all(Array.from({ length: plan.width }, worker))
  if (stops[0] !== undefined) {
    say(`Stopped early: ${stops[0]}`)
    process.exitCode = 1
  }
  say(`\n${table(results)}\n\nSaved ${saveResults(results)}`)
}

function estimate(jobs: readonly Job[], width: number): string {
  const long = jobs.filter((job) => job.case.settings.history !== undefined).length
  const tokens = long * LONG_RUN_TOKENS + (jobs.length - long) * RUN_TOKENS
  return (
    `${String(jobs.length)} runs, about ${(tokens / 1e6).toFixed(1)}M tokens, most of them cached reads, ` +
    `and ${String(Math.ceil((jobs.length * RUN_MINUTES) / width))} minutes`
  )
}

/** The named cases, or every open and held-out one, with the person's own house if given. */
function jobsOf(names: readonly string[], heldOut: string | undefined, house: string | undefined): Job[] {
  const open = readCases(path.join(EVALS_DIR, 'cases'), names).map((each) => ({ case: each, heldOut: false }))
  const openOnly = names.length > 0 || heldOut === undefined
  const hidden = openOnly ? [] : readCases(heldOut, []).map((each) => ({ case: each, heldOut: true }))
  const jobs = [...open, ...hidden]
  return house === undefined
    ? jobs
    : jobs.map((job) => ({ ...job, case: { ...job.case, house: path.resolve(house), private: true } }))
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      runs: { type: 'string', default: '5' },
      model: { type: 'string', default: DEFAULT_MODEL },
      jobs: { type: 'string', default: String(MAX_JOBS) },
      budget: { type: 'string', default: '60' },
      'max-plan': { type: 'string', default: '70' },
      'held-out': { type: 'string' },
      house: { type: 'string' },
    },
  })
  const [command, ...names] = positionals
  const [before, after] = names
  if (command === 'compare' && before !== undefined && after !== undefined) {
    say(compare(readResults(before), readResults(after)))
    return
  }
  if (command !== 'run' && command !== 'estimate' && command !== 'seal') {
    say(USAGE)
    process.exitCode = 2
    return
  }
  const cases = jobsOf(names, values['held-out'] ?? process.env.SETI_EVALS_HELD_OUT, values.house)
  const jobs = Array.from({ length: Number(values.runs) }, () => cases).flat()
  const width = Math.min(MAX_JOBS, Math.max(1, Number(values.jobs)))
  if (command !== 'seal') {
    say(estimate(jobs, width))
  }
  const [first] = cases
  if (command === 'estimate' || first === undefined) {
    return
  }
  await proveSeal(first.case, first.case.settings.model ?? values.model)
  if (command === 'run') {
    await runAll({
      jobs,
      model: values.model,
      width,
      budget: Number(values.budget) * 1e6,
      maxPlan: Number(values['max-plan']),
    })
  }
}

const interrupted = () => {
  void closeStages().finally(() => process.exit(130))
}
process.once('SIGINT', interrupted)
process.once('SIGTERM', interrupted)

await main()
