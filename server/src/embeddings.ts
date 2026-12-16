import fs from 'node:fs'
import os from 'node:os'
import { parseEnv } from 'node:util'
import { DEFAULT_EMBEDDING_DIMENSIONS, DEFAULT_EMBEDDING_MODEL, OPENAI_API_HOST } from '@seti/shared'
import { EA_ENV_PATH } from './config.js'
import { credential } from './credentials.js'
import { headOf, refusalOf, scrubbedOf } from './ea-provider-probe.js'
import { errorText } from './error-text.js'

const BATCH_TIMEOUT_MS = 30_000
const QUERY_TIMEOUT_MS = 3_000
const QUERY_CACHE_MAX = 200
const PROBE_TEXT = 'Seti checks that this endpoint embeds text.'

/** Turns texts into vectors of one length, in input order. */
export interface Embedder {
  embed: (texts: readonly string[], timeoutMs?: number) => Promise<number[][]>
}

/** Any OpenAI-compatible embeddings endpoint: a hosted API, a gateway or a local model server. */
export interface EmbedderConfig {
  /** The base URL the /embeddings path is added to, such as https://api.openai.com/v1. */
  base_url: string
  model: string
  /** Sent as a bearer token; null for a local server that takes none. */
  key: string | null
  /** The length asked of the model, or null for the model's own. */
  dimensions: number | null
}

/** What OpenAI's own API is reached at, and what Seti asks of it when only a host key is set. */
export const OPENAI_BASE_URL = `https://${OPENAI_API_HOST}/v1`

interface EmbeddingResponse {
  data?: { index: number; embedding: number[] }[]
}

const hostOf = (config: EmbedderConfig) => new URL(config.base_url).host

/** One request to the endpoint; the key stays in this closure, never in the process environment. */
async function request(config: EmbedderConfig, texts: readonly string[], timeoutMs: number): Promise<number[][]> {
  const key = config.key ?? ''
  const res = await fetch(`${config.base_url}/embeddings`, {
    method: 'POST',
    headers: {
      ...(config.key === null ? {} : { authorization: `Bearer ${config.key}` }),
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: config.model,
      input: texts,
      ...(config.dimensions === null ? {} : { dimensions: config.dimensions }),
    }),
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    const said = refusalOf(await headOf(res))
    const why = said === '' ? res.statusText : said
    throw new Error(scrubbedOf(`${hostOf(config)} answered ${String(res.status)}: ${why}`, key))
  }
  const body = (await res.json()) as EmbeddingResponse
  const vectors = (body.data ?? []).toSorted((a, b) => a.index - b.index).map((item) => item.embedding)
  if (vectors.length !== texts.length) {
    throw new Error(`${hostOf(config)} returned ${String(vectors.length)} vectors for ${String(texts.length)} texts`)
  }
  return vectors
}

/**
 * An embedder on an OpenAI-compatible endpoint. With `length`, a vector of any other length is an
 * error, so a model that changed behind the same name never mixes into the index.
 */
export function endpointEmbedder(config: EmbedderConfig, length: number | null = null): Embedder {
  return {
    embed: async (texts, timeoutMs = BATCH_TIMEOUT_MS) => {
      if (texts.length === 0) {
        return []
      }
      const vectors = await request(config, texts, timeoutMs)
      const wrong = vectors.find((vector) => vector.length !== (length ?? vectors[0]?.length))
      if (wrong !== undefined) {
        throw new Error(
          `${hostOf(config)} returned ${String(wrong.length)} numbers where the index holds ${String(length)}`,
        )
      }
      return vectors
    },
  }
}

/** One embedding request: the vector length on success, or the endpoint's answer, key scrubbed. */
export async function probeEmbedder(
  config: EmbedderConfig,
): Promise<{ ok: true; length: number; message: string } | { ok: false; message: string }> {
  try {
    const [vector] = await request(config, [PROBE_TEXT], BATCH_TIMEOUT_MS)
    const length = vector?.length ?? 0
    return { ok: true, length, message: `${config.model} at ${hostOf(config)} returned ${String(length)} numbers` }
  } catch (e) {
    return { ok: false, message: scrubbedOf(errorText(e), config.key ?? '') }
  }
}

const expandHome = (file: string) => (file.startsWith('~/') ? `${os.homedir()}${file.slice(1)}` : file)

/** OPENAI_API_KEY from the environment, the openai-api-key credential or the EA's env file. */
export function readEmbeddingKey(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  envFile = EA_ENV_PATH,
): string | null {
  const direct = environment.OPENAI_API_KEY?.trim() ?? ''
  if (direct !== '') {
    return direct
  }
  const stored = credential('openai-api-key')
  if (stored !== null) {
    return stored
  }
  try {
    const key = parseEnv(fs.readFileSync(expandHome(envFile), 'utf8')).OPENAI_API_KEY?.trim() ?? ''
    return key === '' ? null : key
  } catch {
    return null
  }
}

/** OpenAI with the host's key, as Seti embedded before an endpoint could be set. */
export const hostEmbedderConfig = (key: string): EmbedderConfig => ({
  base_url: OPENAI_BASE_URL,
  model: DEFAULT_EMBEDDING_MODEL,
  key,
  dimensions: DEFAULT_EMBEDDING_DIMENSIONS,
})

/** Embeds search queries with a short deadline, remembering recent ones. */
export function queryEmbedder(embedder: Embedder) {
  const recent = new Map<string, number[]>()
  return async (query: string): Promise<number[]> => {
    const known = recent.get(query)
    if (known !== undefined) {
      return known
    }
    const [vector] = await embedder.embed([query], QUERY_TIMEOUT_MS)
    if (vector === undefined) {
      throw new Error('the embeddings endpoint returned no vector')
    }
    if (recent.size >= QUERY_CACHE_MAX) {
      recent.delete(recent.keys().next().value ?? query)
    }
    recent.set(query, vector)
    return vector
  }
}
