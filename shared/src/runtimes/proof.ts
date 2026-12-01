import { z } from 'zod'
import tracked from './proof.json' with { type: 'json' }
import { STORED_RUNTIMES, type StoredRuntime } from './stored.js'

/** What a supported model must pass through Seti against its provider's API (docs/model-proof.md). */
export const PROOF_FEATURES = [
  'chat',
  'edit',
  'allow',
  'deny',
  'no_ask',
  'question',
  'seti_tool',
  'connection',
  'stop_resume',
  'update',
  'restart',
  'continue_on',
  'usage',
] as const
export type ProofFeature = (typeof PROOF_FEATURES)[number]

/** Each feature as a failed list names it. */
export const PROOF_FEATURE_NAMES: Record<ProofFeature, string> = {
  chat: 'Chat',
  edit: 'File edit',
  allow: 'Allow',
  deny: 'Deny',
  no_ask: 'No-ask mode',
  question: 'Question',
  seti_tool: 'Seti tool',
  connection: 'Connection',
  stop_resume: 'Stop and resume',
  update: 'Update',
  restart: 'Restart',
  continue_on: 'Continue on',
  usage: 'Usage',
}

/** Each feature as a sentence names it, where Settings says which one check keeps models back. */
export const PROOF_FEATURE_PHRASES: Record<ProofFeature, string> = {
  chat: 'chatting',
  edit: 'editing a file',
  allow: 'allowing a held call',
  deny: 'denying a held call',
  no_ask: 'running a call without asking',
  question: 'asking you a question',
  seti_tool: "using Seti's tools",
  connection: 'using a connection',
  stop_resume: 'stopping and resuming',
  update: 'taking a message mid-turn',
  restart: 'restarting its session',
  continue_on: "continuing another agent's work",
  usage: 'recording its usage',
}

/** `na` marks a feature the runtime does not have, or Continue on with no second runtime set up. */
const PROOF_OUTCOMES = ['pass', 'fail', 'skip', 'na'] as const
export type ProofOutcome = (typeof PROOF_OUTCOMES)[number]

const proofRow = z.strictObject({
  runtime: z.enum(STORED_RUNTIMES),
  model: z.string().min(1),
  feature: z.enum(PROOF_FEATURES),
  outcome: z.enum(PROOF_OUTCOMES),
  reason: z.string(),
  date: z.string(),
  version: z.string(),
})
export type ProofRow = z.infer<typeof proofRow>

export const proofFile = z.strictObject({ rows: z.array(proofRow) })

/** The proof rows tracked with the code, which a server reads unless a test names its own. */
export const TRACKED_PROOF: readonly ProofRow[] = proofFile.parse(tracked).rows

/** Where a model stands: proven once every feature passed or does not apply, and what failed. */
export interface ModelStanding {
  model: string
  proven: boolean
  failed: ProofFeature[]
}

/** A model's standing in the proof rows. */
export function modelProof(
  runtime: StoredRuntime,
  model: string,
  rows: readonly ProofRow[],
): Omit<ModelStanding, 'model'> {
  const own = rows.filter((row) => row.runtime === runtime && row.model === model)
  const outcome = (feature: ProofFeature) => own.find((row) => row.feature === feature)?.outcome
  return {
    proven: PROOF_FEATURES.every((feature) => ['pass', 'na'].includes(outcome(feature) ?? 'skip')),
    failed: PROOF_FEATURES.filter((feature) => outcome(feature) === 'fail'),
  }
}

/** The one feature every model fails while none is proven and none failed anything else. */
export function sharedFailure(standings: readonly ModelStanding[]): ProofFeature | null {
  const [feature] = standings[0]?.failed ?? []
  if (feature === undefined) {
    return null
  }
  const fitsAll = standings.every((each) => !each.proven && each.failed.length === 1 && each.failed.includes(feature))
  return fitsAll ? feature : null
}

/** Whether Seti offers a model for new agents: only once the proof shows it working (RT-16). */
export const modelOffered = (runtime: StoredRuntime, model: string, rows: readonly ProofRow[]): boolean =>
  modelProof(runtime, model, rows).proven

/** The rows of a model that passed every feature, as a test's own proof file declares it proven. */
export const passingRows = (runtime: StoredRuntime, model: string): ProofRow[] =>
  PROOF_FEATURES.map((feature) => ({ runtime, model, feature, outcome: 'pass', reason: '', date: '', version: '' }))
