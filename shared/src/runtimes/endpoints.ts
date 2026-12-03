import { z } from 'zod'
import { connectionHost } from '../connections.js'

/** What a custom model's id starts with, as a start and the model selector name it. */
const CUSTOM_PREFIX = 'custom:'

/** The id a new agent names to run on the endpoint: `custom:<name>`. */
export const customModelId = (name: string): string => `${CUSTOM_PREFIX}${name}`

/** The endpoint a model id names, or null for a model of a built-in provider. */
export const customEndpointName = (model: string | null | undefined): string | null =>
  model?.startsWith(CUSTOM_PREFIX) === true ? model.slice(CUSTOM_PREFIX.length) : null

/** The context window Seti assumes, in thousands of tokens, unless the user sets one. */
export const DEFAULT_CONTEXT_K = 32

/**
 * An OpenAI-compatible endpoint the user added, which Codex agents reach through the egress
 * proxy with the key in its connection; Seti has not proven its model. Never holds the key.
 */
export interface ModelEndpoint {
  id: string
  name: string
  base_url: string
  /** The model id the endpoint serves, as its API names it. */
  model: string
  /** The context window in thousands of tokens, which compaction keeps under. */
  context_k: number
  /** Whether the model reads images; off, Seti leaves images out with a line saying so. */
  images: boolean
  /** The connection that holds the key, by name. */
  connection: string
  /** How many agents not archived run on its model; a change reaches them at their next turn. */
  agents: number
  created_at: string
}

const NAME = /^[a-z][a-z0-9_]{1,39}$/
const MODEL = /^[\w.:/@-]{1,200}$/
const ADDRESS = /^[\d.]+$/

/** The host of an https base URL a connection can carry, or why it cannot be one. */
function baseUrlProblem(value: string): string | null {
  if (!URL.canParse(value)) {
    return 'Give the base URL, such as https://llm.example.com/v1'
  }
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.port !== '') {
    return "Use https on its default port; Seti's proxy adds the key only there"
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return 'Leave the login, query and fragment out of the base URL'
  }
  if (ADDRESS.test(url.hostname) || !connectionHost.safeParse(url.hostname).success) {
    return "Use the server's host name, not an address"
  }
  return null
}

/** The base URL without a trailing slash, as Codex joins paths to it. */
const baseUrl = z
  .string()
  .trim()
  .max(500)
  .superRefine((value, ctx) => {
    const problem = baseUrlProblem(value)
    if (problem !== null) {
      ctx.addIssue({ code: 'custom', message: problem })
    }
  })
  .transform((value) => (value.endsWith('/') ? value.slice(0, -1) : value))

/** A custom endpoint as the user adds it; the key goes into its connection and nowhere else. */
export const modelEndpointInput = z.strictObject({
  name: z.string().trim().toLowerCase().regex(NAME, 'Use lowercase letters, digits and underscores, such as onprem'),
  base_url: baseUrl,
  model: z.string().trim().regex(MODEL, 'Give the model id as the endpoint names it'),
  key: z.string().trim().min(1, 'Give the key; any text for a server that takes none').max(4096),
  context_k: z.int().min(4).max(2000).default(DEFAULT_CONTEXT_K),
  images: z.boolean().default(false),
})
export type ModelEndpointInput = z.input<typeof modelEndpointInput>
export type ModelEndpointRequest = z.output<typeof modelEndpointInput>

/** A change to an endpoint: the same fields, with an empty or missing key keeping the stored one. */
export const modelEndpointEdit = modelEndpointInput.extend({
  key: z
    .string()
    .trim()
    .max(4096)
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
})
export type ModelEndpointEditRequest = z.output<typeof modelEndpointEdit>

/** The host a base URL names, which the endpoint's key and an agent's model calls go to. */
export const endpointHost = (url: string): string => new URL(url).hostname
