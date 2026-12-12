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
import { eaSocketPut } from './ea-socket.js'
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
async function storedBody(): Promise<object> {
  const row = await eaProviderRows.get()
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

/** Sends the EA a body on its socket and says what it did; the key never appears in the answer. */
async function sendToEa(target: EaProviderTarget, body: object): Promise<EaApplied> {
  if (target.token === null) {
    return { state: 'refused', detail: 'Seti has no EA token (local-token-ea), so it sent the EA nothing' }
  }
  const key = 'key' in body && typeof body.key === 'string' ? body.key : ''
  let answer: Awaited<ReturnType<typeof eaSocketPut>>
  try {
    answer = await eaSocketPut({ path: target.socket, token: target.token }, EA_PROVIDER_PATH, body)
  } catch (e) {
    return { state: 'refused', detail: scrubbedOf(`The EA did not answer: ${errorText(e)}`, key) }
  }
  if (answer === null) {
    return { state: 'not_running', detail: null }
  }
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

/** Hands the EA the saved provider, or the host file when none is saved; for the EA's own ask. */
export async function applyToEa(target: EaProviderTarget): Promise<EaApplied> {
  return sendToEa(target, await storedBody())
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

const lock = async (tx: Db) => tx`SELECT pg_advisory_xact_lock(${PROVIDER_LOCK})`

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

/**
 * Hands the EA the provider and saves it, with its key, only once the EA took it or is not
 * running; a provider the EA refuses is not saved. Audited without the key.
 */
export async function saveProvider(input: EaProviderRequest, target: EaProviderTarget): Promise<EaProviderSaved> {
  refuseDelegates(WHAT)
  const outcome = await transaction(async (tx) => {
    await lock(tx)
    const before = await eaProviderRows.get(tx)
    const ea = await sendToEa(target, providerBody(input, await keyFor(input, before)))
    if (ea.state === 'refused') {
      return { ea, before, saved: false }
    }
    const { kind, api, base_url, model, effort } = input
    await eaProviderRows.put(tx, { kind, api, base_url, model, effort, updated_at: now() })
    if (input.key !== null) {
      await sealedSecrets.put(EA_PROVIDER_KEY_SECRET, input.key, tx)
    }
    return { ea, before, saved: true }
  })
  if (outcome.saved) {
    await recordSaved(input, outcome.before)
  }
  return { status: await providerStatus(), ea: outcome.ea }
}

/** Removes the saved provider and its key, so the EA goes back to its host file and drops the key. */
export async function removeProvider(target: EaProviderTarget): Promise<EaProviderSaved> {
  refuseDelegates(WHAT)
  const before = await transaction(async (tx) => {
    await lock(tx)
    const row = await eaProviderRows.get(tx)
    await eaProviderRows.delete(tx)
    await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET, tx)
    return row
  })
  if (before !== null) {
    await audit.record({
      actor: 'user',
      kind: 'ea.provider_removed',
      subject_type: 'ea',
      summary: 'EA provider removed; the EA uses its host file',
      detail: { host: eaProviderHost(before), model: before.model },
    })
  }
  return { status: await providerStatus(), ea: await sendToEa(target, { source: 'host' }) }
}

/** One minimal request to the provider with the given or saved key; nothing is stored. */
export async function testProvider(input: EaProviderRequest): Promise<EaProviderTest> {
  refuseDelegates(WHAT)
  return probeProvider(input, await keyFor(input, await eaProviderRows.get()))
}
