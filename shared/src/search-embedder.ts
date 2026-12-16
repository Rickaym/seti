import { z } from 'zod'
import { EA_PROVIDER_KINDS, LOOPBACK_HOSTS, OPENAI_API_HOST, PROVIDER_MODEL, providerBaseUrl } from './ea-provider.js'

/** OpenAI's own API, or any OpenAI-compatible embeddings endpoint at a base URL the user gives. */
export const EMBEDDER_KINDS = EA_PROVIDER_KINDS
export type EmbedderKind = (typeof EMBEDDER_KINDS)[number]

/** What Seti embeds with on the host's OpenAI key; short vectors keep the index small. */
export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small'
export const DEFAULT_EMBEDDING_DIMENSIONS = 512
/** pgvector indexes vectors of at most 2,000 numbers. */
export const EMBEDDING_DIMENSIONS_MAX = 2000
const EMBEDDING_DIMENSIONS_MIN = 32

/** Where the embeddings endpoint comes from: Settings, the host's OpenAI key, or nowhere. */
export type EmbedderSource = 'seti' | 'host' | 'none'

/** The endpoint the user saved for search; the key is never sent, only whether it is set. */
export interface SearchEmbedder {
  kind: EmbedderKind
  /** The endpoint's base URL; null for OpenAI. */
  base_url: string | null
  model: string
  /** The vector length asked of the model, or null for the model's own. */
  dimensions: number | null
  key_set: boolean
  updated_at: string
}

/** What Settings shows: the saved endpoint, and where indexing sends text now. */
export interface SearchEmbedderStatus {
  stored: SearchEmbedder | null
  source: EmbedderSource
  /** The host that receives conversation text and queries, or null with no endpoint. */
  host: string | null
  /** The host is this machine, so no text leaves it. */
  local: boolean
  model: string | null
  /** The length of the vectors the endpoint returns. */
  length: number | null
  /** Every host that has received conversation text to embed, with how many documents, most first. */
  sent: { host: string; documents: number }[]
}

/** A save's outcome: the new status and whether every document is embedded again. */
export interface SearchEmbedderSaved {
  status: SearchEmbedderStatus
  reembedding: boolean
}

/** The answer of one embedding request with the endpoint; `message` is scrubbed of the key. */
export interface SearchEmbedderTest {
  ok: boolean
  message: string
}

/** The endpoint as the user saves or tests it; an empty key keeps the saved one for the same host. */
export const searchEmbedderInput = z
  .strictObject({
    kind: z.enum(EMBEDDER_KINDS),
    base_url: providerBaseUrl.nullish(),
    model: z.string().trim().regex(PROVIDER_MODEL, 'Give the model or deployment name as the endpoint names it'),
    dimensions: z.number().int().min(EMBEDDING_DIMENSIONS_MIN).max(EMBEDDING_DIMENSIONS_MAX).nullish(),
    key: z
      .string()
      .trim()
      .max(4096)
      .regex(/^[!-~]*$/, 'A key is printable ASCII with no spaces')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'endpoint' && (value.base_url ?? '') === '') {
      ctx.addIssue({ code: 'custom', path: ['base_url'], message: 'Give the endpoint base URL' })
    }
  })
  .transform(({ base_url: url, key, dimensions, ...rest }) => ({
    ...rest,
    base_url: rest.kind === 'endpoint' ? (url ?? null) : null,
    dimensions: dimensions ?? null,
    key: key === undefined || key === '' ? null : key,
  }))
export type SearchEmbedderInput = z.input<typeof searchEmbedderInput>
export type SearchEmbedderRequest = z.output<typeof searchEmbedderInput>

/** The host an endpoint's requests and key go to. */
export const embedderHost = (endpoint: { kind: EmbedderKind; base_url: string | null }): string =>
  endpoint.kind === 'openai' || endpoint.base_url === null ? OPENAI_API_HOST : new URL(endpoint.base_url).host

/** Whether a host, as `embedderHost` gives it, is this machine. */
export const isLocalHost = (host: string): boolean => LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname)
