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
import { now, transaction } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { probeProvider, scrubbedOf } from './ea-provider-probe.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { eaSend, type EaTarget } from './routes/ea.js'
import { sealedSecrets, secret, secretStamp } from './secrets.js'
import { eaProviderRows, type EaProviderRow } from './store/ea-provider.js'

const WHAT = "see or change the EA's provider or its key"

/** The path on the EA that takes its provider; Seti alone calls it, with the EA's token. */
const EA_PROVIDER_PATH = '/provider'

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

/** What the EA is sent: the saved provider with its key, or word to go back to its host file. */
async function eaBody(): Promise<object> {
  const row = await eaProviderRows.get()
  const key = row === null ? null : await secret(EA_PROVIDER_KEY_SECRET)
  if (row === null || key === null) {
    return { source: 'host' }
  }
  const { kind, api, base_url, model, effort } = row
  return { source: 'seti', kind, api, base_url, model, effort, key }
}

const detailOf = (body: unknown): string => {
  if (typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string') {
    return body.detail
  }
  return 'The EA refused the provider'
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Hands the EA its provider over its own token; it restarts when the provider changed. */
export async function applyToEa(target: EaTarget): Promise<EaApplied> {
  if (!LOOPBACK.has(new URL(target.url).hostname)) {
    return { state: 'refused', detail: 'Seti sends the provider only to an EA on this machine' }
  }
  const body = await eaBody()
  const key = 'key' in body && typeof body.key === 'string' ? body.key : ''
  let answer: Awaited<ReturnType<typeof eaSend>>
  try {
    answer = await eaSend(target, EA_PROVIDER_PATH, body)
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
    return { state: 'refused', detail: scrubbedOf(detailOf(answer.body), key) }
  }
  const restarting =
    typeof answer.body === 'object' && answer.body !== null && 'restarting' in answer.body && answer.body.restarting
  return { state: restarting === true ? 'restarting' : 'unchanged', detail: null }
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

/** Saves the provider and its key, audited without the key, then hands it to the EA. */
export async function saveProvider(input: EaProviderRequest, target: EaTarget): Promise<EaProviderSaved> {
  refuseDelegates(WHAT)
  const before = await eaProviderRows.get()
  await keyFor(input, before)
  const { kind, api, base_url, model, effort } = input
  await transaction(async (tx) => {
    await eaProviderRows.put(tx, { kind, api, base_url, model, effort, updated_at: now() })
    if (input.key !== null) {
      await sealedSecrets.put(EA_PROVIDER_KEY_SECRET, input.key, tx)
    }
  })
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
  return { status: await providerStatus(), ea: await applyToEa(target) }
}

/** Removes the saved provider and its key, so the EA goes back to its host file. */
export async function removeProvider(target: EaTarget): Promise<EaProviderSaved> {
  refuseDelegates(WHAT)
  const before = await eaProviderRows.get()
  await transaction(async (tx) => {
    await eaProviderRows.delete(tx)
    await sealedSecrets.remove(EA_PROVIDER_KEY_SECRET, tx)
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
  return { status: await providerStatus(), ea: await applyToEa(target) }
}

/** One minimal request to the provider with the given or saved key; nothing is stored. */
export async function testProvider(input: EaProviderRequest): Promise<EaProviderTest> {
  refuseDelegates(WHAT)
  return probeProvider(input, await keyFor(input, await eaProviderRows.get()))
}
