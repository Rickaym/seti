import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  EA_PROVIDER_KEY_SECRET,
  EMBEDDING_DIMENSIONS_MAX,
  SEARCH_EMBEDDER_KEY_SECRET,
  eaProviderHost,
  embedderHost,
  isLocalHost,
  type SearchEmbedder,
  type SearchEmbedderRequest,
  type SearchEmbedderSaved,
  type SearchEmbedderStatus,
  type SearchEmbedderTest,
} from '@seti/shared'
import { audit } from './audit.js'
import { now, transaction } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import {
  OPENAI_BASE_URL,
  hostEmbedderConfig,
  probeEmbedder,
  readEmbeddingKey,
  type EmbedderConfig,
} from './embeddings.js'
import { HttpError } from './http.js'
import { sealedSecrets, secret, secretStamp } from './secrets.js'
import { eaIndex } from './store/ea-index.js'
import { eaProviderRows } from './store/ea-provider.js'
import { searchEmbedderRows, type SearchEmbedderRow } from './store/search-embedder.js'

const WHAT = "see or change search's embeddings endpoint or its key"

/** The endpoint indexing and search use, the length of its vectors, and where it came from. */
export interface ActiveEmbedder {
  config: EmbedderConfig
  length: number
  source: 'seti' | 'host'
}

type Fields = Pick<SearchEmbedderRequest, 'kind' | 'base_url' | 'model' | 'dimensions'>

const configOf = (fields: Fields, key: string | null): EmbedderConfig => ({
  base_url: fields.base_url ?? OPENAI_BASE_URL,
  model: fields.model,
  key,
  dimensions: fields.dimensions,
})

/** The endpoint saved in Settings, else OpenAI with the host's key, else none. */
export async function activeEmbedder(): Promise<ActiveEmbedder | null> {
  const row = await searchEmbedderRows.get()
  if (row !== null) {
    return { config: configOf(row, await secret(SEARCH_EMBEDDER_KEY_SECRET)), length: row.length, source: 'seti' }
  }
  const key = readEmbeddingKey()
  return key === null ? null : { config: hostEmbedderConfig(key), length: DEFAULT_EMBEDDING_DIMENSIONS, source: 'host' }
}

/** Names the endpoint, model and length vectors come from; vectors of two spaces never mix. */
export const spaceOf = (active: ActiveEmbedder): string =>
  `${new URL(active.config.base_url).host}|${active.config.model}|${String(active.length)}`

const shown = (row: SearchEmbedderRow, keySet: boolean): SearchEmbedder => ({
  kind: row.kind,
  base_url: row.base_url,
  model: row.model,
  dimensions: row.dimensions,
  key_set: keySet,
  updated_at: row.updated_at,
})

/** The saved endpoint without its key, and the host that receives text now. */
export async function embedderStatus(): Promise<SearchEmbedderStatus> {
  refuseDelegates(WHAT)
  const row = await searchEmbedderRows.get()
  const stored = row === null ? null : shown(row, (await secretStamp(SEARCH_EMBEDDER_KEY_SECRET)) !== null)
  const active = await activeEmbedder()
  const sent = await eaIndex.sentHosts()
  if (active === null) {
    return { stored, source: 'none', host: null, local: false, model: null, length: null, sent }
  }
  const host = new URL(active.config.base_url).host
  const { source, length } = active
  return { stored, source, host, local: isLocalHost(host), model: active.config.model, length, sent }
}

/** The EA provider's key when it serves the same host, so one resource needs its key once. */
async function eaKeyFor(host: string): Promise<string | null> {
  const ea = await eaProviderRows.get()
  return ea !== null && eaProviderHost(ea) === host ? secret(EA_PROVIDER_KEY_SECRET) : null
}

interface KeyChoice {
  key: string | null
  from: 'given' | 'saved' | 'ea' | 'none'
}

/**
 * The key for `input`: the one given, the saved one while the host stays the same, the EA's own
 * for its host, or none for a server on this machine.
 */
async function keyFor(input: SearchEmbedderRequest, before: SearchEmbedderRow | null): Promise<KeyChoice> {
  if (input.key !== null) {
    return { key: input.key, from: 'given' }
  }
  const host = embedderHost(input)
  const saved = before !== null && embedderHost(before) === host ? await secret(SEARCH_EMBEDDER_KEY_SECRET) : null
  if (saved !== null) {
    return { key: saved, from: 'saved' }
  }
  const ea = await eaKeyFor(host)
  if (ea !== null) {
    return { key: ea, from: 'ea' }
  }
  if (isLocalHost(host)) {
    return { key: null, from: 'none' }
  }
  throw new HttpError(400, `Give the key for ${host}`)
}

/** One embedding request with the given, saved or EA key; nothing is stored. */
export async function testEmbedder(input: SearchEmbedderRequest): Promise<SearchEmbedderTest> {
  refuseDelegates(WHAT)
  const { key } = await keyFor(input, await searchEmbedderRows.get())
  const probe = await probeEmbedder(configOf(input, key))
  if (probe.ok && probe.length > EMBEDDING_DIMENSIONS_MAX) {
    return { ok: false, message: tooLong(probe.length) }
  }
  return { ok: probe.ok, message: probe.message }
}

const tooLong = (length: number) =>
  `The model returns ${String(length)} numbers and pgvector indexes at most ${String(EMBEDDING_DIMENSIONS_MAX)}; set Dimensions`

/** Hands the index the endpoint now in force; true when every document is embedded again. */
type Apply = () => Promise<boolean>

/**
 * Checks the endpoint with one embedding, saves it with its key, sealed, and moves the index to
 * it. A model, length or host that differs from the stored vectors' drops them, and the index
 * pass embeds every document again in the background. Audited without the key.
 */
export async function saveEmbedder(input: SearchEmbedderRequest, apply: Apply): Promise<SearchEmbedderSaved> {
  refuseDelegates(WHAT)
  const before = await searchEmbedderRows.get()
  const choice = await keyFor(input, before)
  const probe = await probeEmbedder(configOf(input, choice.key))
  if (!probe.ok) {
    throw new HttpError(400, probe.message)
  }
  if (probe.length > EMBEDDING_DIMENSIONS_MAX) {
    throw new HttpError(400, tooLong(probe.length))
  }
  const { kind, base_url, model, dimensions } = input
  await transaction(async (tx) => {
    await searchEmbedderRows.put(tx, { kind, base_url, model, dimensions, length: probe.length, updated_at: now() })
    if (choice.key === null) {
      await sealedSecrets.remove(SEARCH_EMBEDDER_KEY_SECRET, tx)
    } else if (choice.from !== 'saved') {
      await sealedSecrets.put(SEARCH_EMBEDDER_KEY_SECRET, choice.key, tx)
    }
  })
  const host = embedderHost(input)
  await audit.record({
    actor: 'user',
    kind: 'ea.search_endpoint_changed',
    subject_type: 'ea',
    summary: `Search embeddings set to ${model} at ${host}`,
    detail: {
      kind,
      host,
      model,
      dimensions,
      length: probe.length,
      key_from: choice.from,
      was_host: before === null ? null : embedderHost(before),
      was_model: before?.model ?? null,
    },
  })
  return { reembedding: await apply(), status: await embedderStatus() }
}

/** Removes the saved endpoint and its key; search goes back to the host's OpenAI key, if any. */
export async function removeEmbedder(apply: Apply): Promise<SearchEmbedderSaved> {
  refuseDelegates(WHAT)
  const before = await transaction(async (tx) => {
    const row = await searchEmbedderRows.get(tx)
    await searchEmbedderRows.delete(tx)
    await sealedSecrets.remove(SEARCH_EMBEDDER_KEY_SECRET, tx)
    return row
  })
  if (before !== null) {
    await audit.record({
      actor: 'user',
      kind: 'ea.search_endpoint_removed',
      subject_type: 'ea',
      summary: 'Search embeddings endpoint removed',
      detail: { host: embedderHost(before), model: before.model },
    })
  }
  return { reembedding: await apply(), status: await embedderStatus() }
}
