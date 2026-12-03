import fs from 'node:fs'
import path from 'node:path'
import type { AgentCapabilities, ProofFeature, ProofRow, RuntimesStatus, StoredRuntime, Task } from '@seti/shared'
import { Looped, NoAccess, ProofFailure, UsageLimit, type Api } from './api.js'
import type { Echo } from './echo.js'
import { allow, chat, deny, edit, noAsk, question } from './features-basic.js'
import { connection, continueOn, restart, setiTool, stopResume, update, usage } from './features-platform.js'
import { cleanText, outcomeOf, type Budget } from './results.js'
import { ProofNotApplicable, ProofSkip, type Features, type Run } from './run.js'
import { runtimeVersion } from './runtimes.js'
import { lastWords, transcript } from './transcript.js'

/** The longest one feature may take, its few turns included. */
const FEATURE_MS = 420_000

const FEATURES: Features = {
  chat,
  edit,
  allow,
  deny,
  no_ask: noAsk,
  question,
  seti_tool: setiTool,
  connection,
  stop_resume: stopResume,
  update,
  restart,
  continue_on: continueOn,
  usage,
}

export interface ModelPlan {
  runtime: StoredRuntime
  model: string
  features: ProofFeature[]
  caps: AgentCapabilities
  status: RuntimesStatus
  /** Why the runtime cannot start an agent here; null when it can. */
  skip: string | null
  /** Where each row is said as it ends; standard output unless named. */
  say?: (line: string) => void
}

/** Another runtime's cheapest-looking model, for an agent that Continue on moves to this one. */
function otherRuntime(plan: ModelPlan): Run['other'] {
  const offer = plan.status.offers.find((each) => each.runtime !== plan.runtime && each.models.length > 0)
  const model = offer?.models.find((each) => /haiku|mini|lite|flash/.test(each.id)) ?? offer?.models[0]
  return offer === undefined || model === undefined ? null : { runtime: offer.runtime, model: model.id }
}

async function withTimeout(work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ProofFailure(`the feature took longer than ${String(FEATURE_MS / 1000)} s`))
    }, FEATURE_MS)
  })
  try {
    await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/** Stops the feature's agents that still run, and adds what they cost to the budget. */
async function settle(client: Api, ids: readonly string[], budget: Budget): Promise<void> {
  for (const id of ids) {
    const agent = await client.get<Task>(`/api/tasks/${id}`)
    if (agent.status === 'running') {
      await client.send('POST', `/api/tasks/${id}/stop`)
    }
    budget.add(agent.cost_usd)
  }
}

/** With SETI_PROVE_DUMP set, keeps a failed feature's transcript there, key-shaped strings masked. */
async function dumpTranscript(run: Run, feature: ProofFeature, taskId: string): Promise<void> {
  const dir = process.env.SETI_PROVE_DUMP
  if (dir === undefined || dir === '') {
    return
  }
  const { raw } = await transcript(run.api, taskId)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(dir, `${run.runtime}-${run.model}-${feature}.json`), cleanText(raw), { mode: 0o600 })
}

async function attempt(run: Run, feature: ProofFeature, budget: Budget): Promise<unknown> {
  if (budget.stopped !== null) {
    return new ProofSkip(budget.stopped)
  }
  const before = run.started.length
  try {
    await withTimeout(FEATURES[feature](run))
    return null
  } catch (e) {
    if (e instanceof UsageLimit) {
      budget.halt(e.message)
      return new ProofSkip(e.message)
    }
    const last = run.started.slice(before).at(-1)
    if (last !== undefined) {
      await dumpTranscript(run, feature, last).catch(() => undefined)
    }
    if (e instanceof ProofFailure && !(e instanceof Looped) && last !== undefined) {
      const words = await lastWords(run.api, last).catch(() => 'transcript unreadable')
      return new ProofFailure(`${e.message} (${words})`)
    }
    return e
  } finally {
    await settle(run.api, run.started.slice(before), budget).catch(() => undefined)
  }
}

const kindOf = (e: unknown): 'skip' | 'na' | null => {
  if (e instanceof ProofSkip || e instanceof NoAccess) {
    return 'skip'
  }
  return e instanceof ProofNotApplicable ? 'na' : null
}

/** Why the rest of a model's features do not run after `error`: a loop, or a key without access. */
function modelStop(error: unknown, feature: ProofFeature): string | null {
  if (error instanceof Looped) {
    return `the model looped in ${feature}, so its run stopped`
  }
  return error instanceof NoAccess ? error.message : null
}

const print = (line: string) => process.stdout.write(line)

/** Runs each planned feature for one model, saying each row as it ends, and returns them. */
export async function proveModel(client: Api, plan: ModelPlan, echo: Echo, budget: Budget): Promise<ProofRow[]> {
  const say = plan.say ?? print
  const base = {
    runtime: plan.runtime,
    model: plan.model,
    date: new Date().toISOString().slice(0, 10),
    version: runtimeVersion(plan.status, plan.runtime),
  }
  if (plan.skip !== null) {
    return plan.features.map((feature) => ({ ...base, feature, outcome: 'skip', reason: plan.skip ?? '' }))
  }
  const run: Run = { api: client, ...plan, other: otherRuntime(plan), echo, started: [] }
  const rows: ProofRow[] = []
  let halted: string | null = null
  for (const feature of plan.features) {
    const error = halted === null ? await attempt(run, feature, budget) : new ProofSkip(halted)
    halted ??= modelStop(error, feature)
    const { outcome, reason } = outcomeOf(error, kindOf)
    say(`${plan.runtime} ${plan.model} ${feature}: ${outcome} ${reason}\n`)
    rows.push({ ...base, feature, outcome, reason })
  }
  return rows
}
