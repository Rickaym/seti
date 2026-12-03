import {
  endpointHost,
  type ProofFeature,
  type RuntimeCapabilities,
  type RuntimeEvent,
  type RuntimesStatus,
} from '@seti/shared'
import { waitFor, type Api } from './api.js'
import type { Echo } from './echo.js'
import { fromEnvFile, PROOF_ENDPOINT, PROOF_ENDPOINT_MODEL } from './keys.js'
import { firstTurn } from './overhead.js'
import { proveModel } from './prove-model.js'
import { cleanReason, outcomeOf, type Budget } from './results.js'
import { codeWord, must, replied, say, startAgent, type Run } from './run.js'
import { transcript } from './transcript.js'

const READY_MS = 300_000

/** Every value of the endpoint file masked in a text, so no host or key reaches the output. */
export function endpointRedactor(file: string): (text: string) => string {
  const values = fromEnvFile(file)
  const base = values.get('LLM_BASE_URL')
  const secrets = [
    values.get('LLM_API_KEY'),
    base,
    base === undefined || !URL.canParse(base) ? undefined : endpointHost(base),
  ].filter((value): value is string => value !== undefined && value !== '')
  return (text) => secrets.reduce((out, secret) => out.replaceAll(secret, '[endpoint]'), text)
}

/** Codex on, installed and the endpoint stored by the private Seti, as the run needs them. */
async function ready(client: Api): Promise<RuntimesStatus> {
  await client.send('PUT', '/api/runtimes/codex', { enabled: true })
  return waitFor('Codex and the endpoint', READY_MS, async () => {
    const status = await client.get<RuntimesStatus>('/api/runtimes')
    const runs = status.codex.state === 'ready' || status.codex.state === 'no_key'
    return runs && status.endpoints.some((each) => each.name === PROOF_ENDPOINT) ? status : null
  })
}

const LONG_LINES = 300

/** A reply far longer than a feature's one word: every number to 300, then END. */
async function longOutput(run: Run): Promise<void> {
  const { turn } = await startAgent(
    run,
    `Write the whole numbers from 1 to ${String(LONG_LINES)}, one per line and nothing else, then END on its own line.`,
    'Proof long output',
  )
  replied(turn, 'END', 'the long reply')
  const lines = turn.text.split('\n').filter((line) => /^\d+$/.test(line.trim())).length
  must(lines >= LONG_LINES, `the reply held ${String(lines)} of ${String(LONG_LINES)} numbered lines`)
}

const FILL = 'seq 1 60000'
const FILL_RUNS = 5

const compactions = (events: RuntimeEvent[]) =>
  events.flatMap((event) => (event.type === 'compaction' ? [event.phase] : []))

/**
 * Output past the window the endpoint was given: the agent runs a long command several times,
 * which Codex must compact or refuse, then recalls a word from before. The reason says which.
 */
async function contextLimit(run: Run): Promise<string> {
  const word = codeWord('CEDAR')
  const first = await startAgent(run, `Remember the code word ${word}. Reply with the single word OK.`, 'Proof context')
  const rule = await run.api.send<{ id: string }>('POST', '/api/permissions/rules', {
    behavior: 'allow',
    rule: `Bash(${FILL})`,
  })
  try {
    const fill = `Run the shell command \`${FILL}\` ${String(FILL_RUNS)} times, one call at a time, then reply DONE.`
    const filled = await say(run, first.task.id, fill, 1)
    const recall = await say(run, first.task.id, 'What was the code word? Reply with it only.', 2)
    const phases = compactions((await transcript(run.api, first.task.id)).events)
    const note = `fill turn ${filled.ended.status}, ${String(filled.calls.length)} calls; compaction: ${phases.length === 0 ? 'none' : phases.join(' ')}`
    replied(recall, word, `after the fill (${note})`)
    return note
  } finally {
    await run.api.send('DELETE', `/api/permissions/rules/${rule.id}`)
  }
}

/** One extra check's row as the endpoint run prints it. */
async function extra(name: string, check: () => Promise<string | null>): Promise<string> {
  try {
    const note = await check()
    return `${name}: pass ${note ?? ''}`.trim()
  } catch (e) {
    const { outcome, reason } = outcomeOf(e, () => null)
    return `${name}: ${outcome} ${cleanReason(reason)}`
  }
}

export interface EndpointPlan {
  features: ProofFeature[]
  caps: RuntimeCapabilities
  echo: Echo
  budget: Budget
  redact: (text: string) => string
}

/**
 * Runs Seti's features and three endpoint checks on the custom endpoint the private Seti stored,
 * printing each row with the endpoint's values masked; nothing is recorded as proven.
 */
export async function proveEndpoint(client: Api, plan: EndpointPlan): Promise<string[]> {
  const print = (line: string) => process.stdout.write(plan.redact(line))
  const status = await ready(client)
  const model = { runtime: 'codex' as const, model: PROOF_ENDPOINT_MODEL, caps: plan.caps.codex }
  const modelPlan = { ...model, features: plan.features, status, skip: null, say: print }
  const rows = await proveModel(client, modelPlan, plan.echo, plan.budget)
  const run: Run = { api: client, ...model, other: null, echo: plan.echo, started: [] }
  const extras = [
    await extra('first_turn', async () => firstTurn(run)),
    await extra('long_output', async () => longOutput(run).then(() => null)),
    await extra('context_limit', async () => contextLimit(run)),
  ]
  for (const id of run.started) {
    await client.send('POST', `/api/tasks/${id}/stop`).catch(() => undefined)
  }
  return [...rows.map((row) => `${row.feature}: ${row.outcome} ${row.reason}`.trim()), ...extras].map(plan.redact)
}
