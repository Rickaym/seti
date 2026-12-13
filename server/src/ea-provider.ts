import {
  EA_PROVIDER_KEY_SECRET,
  eaProviderHost,
  type EaApplied,
  type EaProvider,
  type EaProviderRequest,
  type EaProviderSaved,
  type EaProviderStatus,
  type EaProviderTest,
} from '@seti/shared'
import { audit } from './audit.js'
import { now, transaction, type Db } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { probeProvider, scrubbedOf } from './ea-provider-probe.js'
import { EaSocketUnsafe, eaAsk } from './ea-socket.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { sealedSecrets, secret, secretStamp } from './secrets.js'
import { eaProviderRows, type EaProviderRow } from './store/ea-provider.js'

const WHAT = "see or change the EA's provider or its key"

/** The path on the EA's socket that takes its provider; Seti alone calls it, with the EA's token. */
const EA_PROVIDER_PATH = '/provider'

/** Held while a save or removal hands the EA its provider, so two changes never interleave. */
const PROVIDER_LOCK = 7_412_202

/** Where Seti hands the EA its provider: the EA's unix socket, and the EA's token if Seti has one. */
export interface EaProviderTarget {
  socket: string
  token: string | null
}

type Fields = Pick<EaProviderRow, 'kind' | 'api' | 'base_url' | 'model' | 'effort'>

const shown = (row: EaProviderRow, keySet: boolean): EaProvider => ({ ...row, key_set: keySet })

/** The saved provider without its key, and which source the EA uses. */
export async function providerStatus(): Promise<EaProviderStatus> {
  refuseDelegates(WHAT)
  const row = await eaProviderRows.get()
  if (row === null) {
    return { stored: null, source: 'host' }
  }
  return { stored: shown(row, (await secretStamp(EA_PROVIDER_KEY_SECRET)) !== null), source: 'seti' }
}

/** What the EA is sent for a provider: its fields, the host Seti checked, and the key. */
const providerBody = ({ kind, api, base_url, model, effort }: Fields, key: string) => ({
  source: 'seti',
  kind,
  api,
  base_url,
  host: eaProviderHost({ kind, base_url }),
  model,
  effort,
  key,
})

/** The saved provider with its key, or word to go back to the host file. */
async function storedBody(tx: Db): Promise<object> {
  const row = await eaProviderRows.get(tx)
  const key = row === null ? null : await secret(EA_PROVIDER_KEY_SECRET)
  return row === null || key === null ? { source: 'host' } : providerBody(row, key)
}

/** The EA's reason from its {"error": {"title", "detail"}} answer. */
function reasonOf(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const { error } = body
    if (typeof error === 'object' && error !== null && 'detail' in error && typeof error.detail === 'string') {
      return error.detail
    }
  }
  return 'The EA refused the provider without a reason'
}

const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null && name in body ? (body as Record<string, unknown>)[name] : undefined

/** What the EA did with a body, and whether that is known: false when it may still apply it. */
interface Sent {
  applied: EaApplied
  settled: boolean
}

const known = (applied: EaApplied): Sent => ({ applied, settled: true })

/** What the EA's answer says it did; the key is scrubbed from any reason. */
function answered(answer: { status: number; body: unknown }, key: string): EaApplied {
  if (answer.status === 404) {
    return { state: 'refused', detail: 'This EA takes its provider only from its host file; upgrade it' }
  }
  if (answer.status >= 400) {
    return { state: 'refused', detail: scrubbedOf(reasonOf(answer.body), key) }
  }
  const problem = field(answer.body, 'problem')
  const detail = typeof problem === 'string' && problem !== '' ? scrubbedOf(problem, key) : null
  return { state: field(answer.body, 'restarting') === true ? 'restarting' : 'unchanged', detail }
}

/** Sends the EA a body on its socket, only one this user alone owns, with the EA's token. */
async function sendToEa(target: EaProviderTarget, body: object): Promise<Sent> {
  if (target.token === null) {
    return known({ state: 'refused', detail: 'Seti has no EA token (local-token-ea), so it sent the EA nothing' })
  }
  const key = 'key' in body && typeof body.key === 'string' ? body.key : ''
  try {
    const socket = { path: target.socket, token: target.token }
    const answer = await eaAsk(socket, { method: 'PUT', path: EA_PROVIDER_PATH, body: JSON.stringify(body) })
    return known(answer === null ? { state: 'not_running', detail: null } : answered(answer, key))
  } catch (e) {
    if (e instanceof EaSocketUnsafe) {
      return known({ state: 'refused', detail: `Seti sent the EA nothing: ${e.message}` })
    }
    const detail = scrubbedOf(`The EA did not answer: ${errorText(e)}`, key)
    return { applied: { state: 'refused', detail }, settled: false }
  }
}

const lock = async (tx: Db) => tx`SELECT pg_advisory_xact_lock(${PROVIDER_LOCK})`

/** Sends the EA what Seti holds, under the lock, so no save or removal can come between. */
async function sendStored(target: EaProviderTarget): Promise<Sent> {
  return transaction(async (tx) => {
    await lock(tx)
    return sendToEa(target, await storedBody(tx))
  })
}

/** Brings the EA back to what Seti holds after a change that failed once the EA may have taken it. */
async function realign(target: EaProviderTarget): Promise<void> {
  try {
    const sent = await sendStored(target)
    if (sent.applied.state === 'refused') {
      process.stderr.write(`EA provider not realigned: ${sent.applied.detail ?? 'refused'}\n`)
    }
  } catch (e) {
    process.stderr.write(`EA provider not realigned: ${errorText(e)}\n`)
  }
}

/** Hands the EA the saved provider, or the host file when none is saved; for the EA's own ask. */
export async function applyToEa(target: EaProviderTarget): Promise<EaApplied> {
  return (await sendStored(target)).applied
}

/** The key to use for `input`: the one given, or the saved one while the host stays the same. */
async function keyFor(input: EaProviderRequest, before: EaProviderRow | null): Promise<string> {
  if (input.key !== null) {
    return input.key
  }
  const host = eaProviderHost(input)
  if (before === null || eaProviderHost(before) !== host) {
    throw new HttpError(400, `Give the key for ${host}; a saved key stays with the host it was given for`)
  }
  const saved = await secret(EA_PROVIDER_KEY_SECRET)
  if (saved === null) {
    throw new HttpError(400, `Give the key for ${host}`)
  }
  return saved
}

async function recordSaved(input: EaProviderRequest, before: EaProviderRow | null): Promise<void> {
  const { kind, api, model, effort } = input
  const host = eaProviderHost(input)
  await audit.record({
    actor: 'user',
    kind: 'ea.provider_changed',
    subject_type: 'ea',
    summary: `EA provider set to ${model} at ${host}`,
    detail: {
      kind,
      api,
      host,
      model,
      effort,
      key_changed: input.key !== null,
      was_host: before === null ? null : eaProviderHost(before),
      was_model: before?.model ?? null,
    },
  })
}

/** A locked change that hands the EA a body; `send` marks that the EA may now hold it. */
type Change<T> = (tx: Db, send: (body: object) => Promise<Sent>) => Promise<T & { sent: Sent }>

/**
 * Runs a change under the lock. When it fails after the EA was sent something, or the EA did
 * not answer and may yet apply it, the EA is sent what Seti holds, so it never keeps what Seti
 * did not save; the EA takes provider changes one at a time, so that comes after the first.
 */
async function aligned<T>(target: EaProviderTarget, change: Change<T>): Promise<T & { sent: Sent }> {
  const handed = { yes: false }
  const send = async (body: object) => {
    handed.yes = true
    return sendToEa(target, body)
  }
  let outcome: T & { sent: Sent }
  try {
    outcome = await transaction(async (tx) => {
      await lock(tx)
      return change(tx, send)
    })
  } catch (e) {
    if (handed.yes) {
      await realign(target)
    }
    throw e
  }
  if (!outcome.sent.settled) {
    await realign(target)
  }
  return outcome
}

/**
 * Hands the EA the provider and saves it, with its key, only once the EA took it or is not
 * running; a provider the EA refuses is not saved. Audited without the key.
 */
export async function saveProvider(input: EaProviderRequest, target: EaProviderTarget): Promise<EaProviderSaved> {
  refuseDelegates(WHAT)
  const outcome = await aligned(target, async (tx, send) => {
    const before = await eaProviderRows.get(tx)
    const sent = await send(providerBody(input, await keyFor(input, before)))
    if (sent.applied.state === 'refused') {
      return { sent, before, saved: false }
    }
    const { kind, api, base_url, model, effort } = input
    await eaProviderRows.put(tx, { kind, api, base_url, model, effort, updated_at: now() })
    if (input.key !== null) {
      await sealedSecrets.put(EA_PROVIDER_KEY_SECRET, input.key, tx)
    }
    return { sent, before, saved: true }
  })
  if (outcome.saved) {
    await recordSaved(input, outcome.before)
  }
  return { status: await providerStatus(), ea: outcome.sent.applied }
}

/** Removes the saved provider and its key, so the EA goes back to its host file and drops the key. */
export async function removeProvider(target: EaProviderTarget): Promise<EaProviderSaved> {
  refuseDelegates(WHAT)
  const outcome = await aligned(target, async (tx, send) => {
    const before = await eaProviderRows.get(tx)
    await eaProviderRows.delete(tx)
    await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET, tx)
    return { before, sent: await send({ source: 'host' }) }
  })
  if (outcome.before !== null) {
    await audit.record({
      actor: 'user',
      kind: 'ea.provider_removed',
      subject_type: 'ea',
      summary: 'EA provider removed; the EA uses its host file',
      detail: { host: eaProviderHost(outcome.before), model: outcome.before.model },
    })
  }
  return { status: await providerStatus(), ea: outcome.sent.applied }
}

/** One minimal request to the provider with the given or saved key; nothing is stored. */
export async function testProvider(input: EaProviderRequest): Promise<EaProviderTest> {
  refuseDelegates(WHAT)
  return probeProvider(input, await keyFor(input, await eaProviderRows.get()))
}
