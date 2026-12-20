import path from 'node:path'
import { parseArgs } from 'node:util'
import {
  DEFAULT_CONTEXT_K,
  PROOF_FEATURES,
  STORED_RUNTIMES,
  type ProofFeature,
  type ProofRow,
  type RuntimeCapabilities,
  type RuntimesStatus,
  type StoredRuntime,
} from '@seti/shared'
import { api, waitFor, type Api } from './api.js'
import { ECHO_HEADER, ECHO_HOST, testConnection, type Echo } from './echo.js'
import { endpointRedactor, proveEndpoint } from './endpoint.js'
import { startInstance } from './instance.js'
import { credentialSource, type KeySource } from './keys.js'
import { proveModel, type ModelPlan } from './prove-model.js'
import { Budget, writeRows } from './results.js'
import { keyedWait, keyState, waitForKey } from './runtimes.js'
import { repairMatrix } from './scenario-repair.js'
import { sidesOf, workersScenario } from './scenario-workers.js'

const USAGE = `Usage: pnpm prove [--runtime claude|codex|gemini] [--model <id>] [--feature <id>]
                  [--budget <usd>] [--key-from-credential <name>:<path>] [--key-env-file <path>]
                  [--root <dir>] [--port <n>] [--keep] [--wait-key]
                  [--scenario workers|repair --pair <runtime>:<model>,<runtime>:<model>]
       pnpm prove --endpoint-env-file <path> [--context-k <n>] [--feature <id>]

Runs each offered model through Seti's features against its provider's own API on a private Seti,
and records one row per runtime, model and feature in shared/src/runtimes/proof.json. It needs
real sign-ins, so it never runs in CI. See docs/model-proof.md.

With --endpoint-env-file, it runs the features against the custom endpoint the file names
(LLM_BASE_URL, LLM_MODEL, LLM_API_KEY) through Codex, plus a first turn with a typical user's
instructions and MCP servers, a long reply and a fill past the context window, and prints the
table with the file's values masked. Nothing is recorded.
`

const PROOF_FILE = path.join(import.meta.dirname, '../../../shared/src/runtimes/proof.json')
const DEFAULT_BUDGET_USD = 5
const ECHO_CONNECTION = 'proof_echo'

/** The values named, comma-separated, or all of them when none is. */
const pick = <T extends string>(all: readonly T[], value: string | undefined, what: string): T[] => {
  if (value === undefined) {
    return [...all]
  }
  return value.split(',').map((name) => {
    const found = all.find((each) => each === name)
    if (found === undefined) {
      throw new Error(`No ${what} ${name}; pick from ${all.join(', ')}`)
    }
    return found
  })
}

async function addEchoConnection(client: Api, echo: Echo): Promise<void> {
  const old = (await client.get<{ id: string; name: string }[]>('/api/connections')).find(
    (each) => each.name === ECHO_CONNECTION,
  )
  if (old !== undefined) {
    await client.send('DELETE', `/api/connections/${old.id}`)
  }
  await client.send('POST', '/api/credentials/profiles/default/hosts', { host: ECHO_HOST }).catch(() => undefined)
  await client.send('POST', '/api/connections', {
    name: ECHO_CONNECTION,
    kind: 'key',
    env: 'PROOF_ECHO',
    hosts: [ECHO_HOST],
    header: { name: ECHO_HEADER, template: '{{value}}' },
    values: { value: echo.value },
    profile_ids: ['default'],
  })
}

/** The models a runtime offers, or the one named, when it can start an agent at all. */
function plans(status: RuntimesStatus, runtime: StoredRuntime, model: string | undefined): string[] {
  const offered = status.offers.find((offer) => offer.runtime === runtime)?.models.map((each) => each.id) ?? []
  return model === undefined ? offered : offered.filter((each) => model.split(',').includes(each))
}

/** How long to wait for a runtime's probe to report the account's models in place of its aliases. */
const PROBE_MS = 120_000

/**
 * The runtimes status once the runtime offers the models named, or, with none named, once its
 * probe replaced the aliases it starts with; else what it offers after the wait.
 */
async function probed(client: Api, runtime: StoredRuntime, named: string | undefined): Promise<RuntimesStatus> {
  const ids = (status: RuntimesStatus) =>
    status.offers.find((offer) => offer.runtime === runtime)?.models.map((model) => model.id) ?? []
  const before = await client.get<RuntimesStatus>('/api/runtimes')
  await client.get('/api/capabilities')
  const ready = (now: RuntimesStatus) =>
    named === undefined
      ? ids(now).join() !== ids(before).join()
      : named.split(',').every((model) => ids(now).includes(model))
  return waitFor('the probed models', PROBE_MS, async () => {
    const now = await client.get<RuntimesStatus>('/api/runtimes')
    return ready(now) ? now : null
  }).catch(async () => client.get<RuntimesStatus>('/api/runtimes'))
}

/** Runs a named scenario each way between the pair's two sides; its rows never decide offers. */
async function scenarios(client: Api, scenario: string | undefined, pair: string | undefined, budget: Budget) {
  if (scenario === undefined) {
    return
  }
  if (scenario === 'repair' && pair !== undefined) {
    const rows = await repairMatrix(client, sidesOf(pair), budget)
    process.stdout.write(`${JSON.stringify({ scenario, rows })}\n`)
    if (rows.some((row) => row.outcome !== 'pass')) {
      process.exitCode = 1
    }
    return
  }
  if (scenario !== 'workers' || pair === undefined) {
    throw new Error('--scenario workers or repair needs --pair <runtime>:<model>,<runtime>:<model>')
  }
  const [a, b] = sidesOf(pair)
  for (const [lead, worker] of [
    [a, b],
    [b, a],
  ] as const) {
    const row = budget.stopped === null ? await workersScenario(client, lead, worker, budget) : null
    process.stdout.write(
      row === null
        ? `workers ${lead.runtime} lead: skipped, ${String(budget.stopped)}\n`
        : `workers ${row.lead} lead, ${row.worker} worker: ${row.outcome} ${row.reason} (${String(row.cost_usd)} USD)\n`,
    )
  }
}

interface KeyOptions {
  'key-from-credential'?: string[] | undefined
  'key-env-file'?: string[] | undefined
  'endpoint-env-file'?: string | undefined
  'context-k'?: string | undefined
}

/** The key files named, by path, with the context window a run gives a custom endpoint. */
function keySources(values: KeyOptions): KeySource[] {
  const file = values['endpoint-env-file']
  const contextK = Number(values['context-k'] ?? DEFAULT_CONTEXT_K)
  return [
    ...(values['key-from-credential'] ?? []).map(credentialSource),
    ...(values['key-env-file'] ?? []).map((each): KeySource => ({ from: 'env-file', path: path.resolve(each) })),
    ...(file === undefined ? [] : [{ from: 'endpoint-file' as const, path: path.resolve(file), contextK }]),
  ]
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      runtime: { type: 'string' },
      model: { type: 'string' },
      feature: { type: 'string' },
      budget: { type: 'string' },
      root: { type: 'string' },
      port: { type: 'string' },
      keep: { type: 'boolean', default: false },
      'wait-key': { type: 'boolean', default: false },
      'key-from-credential': { type: 'string', multiple: true },
      'key-env-file': { type: 'string', multiple: true },
      'endpoint-env-file': { type: 'string' },
      'context-k': { type: 'string' },
      scenario: { type: 'string' },
      pair: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  })
  if (values.help) {
    process.stdout.write(USAGE)
    return
  }
  const runtimes = pick(STORED_RUNTIMES, values.runtime, 'runtime')
  const features: ProofFeature[] = pick(PROOF_FEATURES, values.feature, 'feature')
  const budget = new Budget(values.budget === undefined ? DEFAULT_BUDGET_USD : Number(values.budget))
  const keys = keySources(values)
  const ownClaude = values['endpoint-env-file'] !== undefined
  const instance = await startInstance({
    root: values.root,
    keep: values.keep,
    port: Number(values.port ?? 0),
    keys,
    ownClaude,
  })
  const echo = testConnection()
  const rows: ProofRow[] = []
  const interrupted = () => {
    void instance.close().finally(() => process.exit(1))
  }
  process.once('SIGINT', interrupted)
  process.once('SIGTERM', interrupted)
  try {
    process.stdout.write(`Private Seti at ${instance.origin} (data in ${instance.root})\n`)
    const client = api(instance.origin, instance.token)
    await addEchoConnection(client, echo)
    const caps = await client.get<RuntimeCapabilities>('/api/runtimes/capabilities')
    const endpointFile = values['endpoint-env-file']
    if (endpointFile !== undefined) {
      const redact = endpointRedactor(path.resolve(endpointFile))
      const lines = await proveEndpoint(client, { features, caps, echo, budget, redact })
      process.stdout.write(`\nCustom endpoint, not recorded:\n${lines.join('\n')}\n`)
      return
    }
    for (const runtime of runtimes) {
      const wait = values['wait-key'] ? waitForKey(instance) : keyedWait(keys, runtime)
      const state = await keyState(client, runtime, wait)
      const status = state.ready
        ? await probed(client, runtime, values.model)
        : await client.get<RuntimesStatus>('/api/runtimes')
      const models = state.ready ? plans(status, runtime, values.model) : (values.model?.split(',') ?? state.models)
      for (const model of values.scenario === undefined ? models : []) {
        const plan: ModelPlan = { runtime, model, features, caps: caps[runtime], status, skip: state.reason }
        rows.push(...(await proveModel(client, plan, echo, budget)))
        writeRows(PROOF_FILE, rows)
      }
    }
    await scenarios(client, values.scenario, values.pair, budget)
  } finally {
    await instance.close()
  }
  process.stdout.write(`Reported cost ${budget.total.toFixed(2)} USD of ${String(budget.limit)}\n`)
  for (const row of rows) {
    process.stdout.write(`${row.runtime} ${row.model} ${row.feature}: ${row.outcome} ${row.reason}\n`)
  }
}

await main()
