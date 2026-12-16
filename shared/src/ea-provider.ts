import { z } from 'zod'

/** OpenAI's own API, or another OpenAI-compatible endpoint at a base URL the user gives. */
export const EA_PROVIDER_KINDS = ['openai', 'endpoint'] as const
export type EaProviderKind = (typeof EA_PROVIDER_KINDS)[number]

/** Chat Completions or the Responses API, as the EA's EA_LLM_API names them. */
export const EA_MODEL_APIS = ['chat', 'responses'] as const
export type EaModelApi = (typeof EA_MODEL_APIS)[number]

/** Reasoning efforts the EA sends; `default` leaves the effort to the model. */
export const EA_EFFORTS = ['default', 'none', 'low', 'medium', 'high'] as const
export type EaEffort = (typeof EA_EFFORTS)[number]

/** The host the EA sends every model request to when the kind is OpenAI. */
export const OPENAI_API_HOST = 'api.openai.com'

/** Where the EA's provider comes from: Settings, EA in Seti, or its host file and key files. */
export type EaProviderSource = 'seti' | 'host'

/** The provider the user saved for the EA; the key is never sent, only whether it is set. */
export interface EaProvider {
  kind: EaProviderKind
  api: EaModelApi
  /** The endpoint's base URL; null for OpenAI. */
  base_url: string | null
  /** The model, or the deployment name an endpoint gives it. */
  model: string
  effort: EaEffort
  key_set: boolean
  updated_at: string
}

/** What Settings, EA shows: the saved provider, if any, which wins over the host file. */
export interface EaProviderStatus {
  stored: EaProvider | null
  /** The source the EA uses: `seti` while a provider is saved, else its host file. */
  source: EaProviderSource
}

/** What became of handing the EA a change: it restarts, had it already, is not running or refused. */
export type EaApplyState = 'restarting' | 'unchanged' | 'not_running' | 'refused'

export interface EaApplied {
  state: EaApplyState
  /** The EA's reason when it refused, with any key scrubbed. */
  detail: string | null
}

export interface EaProviderSaved {
  status: EaProviderStatus
  ea: EaApplied
}

/** The answer of one minimal request to the provider; `message` is scrubbed of the key. */
export interface EaProviderTest {
  ok: boolean
  message: string
}

/** Hostnames that name this machine, where plain http is allowed. */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])
/** A model or deployment name as providers spell them. */
export const PROVIDER_MODEL = /^[\w.:/@-]{1,200}$/

/** True for a backslash, a space or a control character, which URL parsers read differently. */
function ambiguous(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code === 0x5c || code <= 0x20 || code === 0x7f) {
      return true
    }
  }
  return false
}

/** Why a base URL cannot be the EA's endpoint, or null when it can. */
export function eaBaseUrlProblem(value: string): string | null {
  if (ambiguous(value)) {
    return 'Leave backslashes, spaces and control characters out of the base URL'
  }
  if (!URL.canParse(value)) {
    return 'Give the base URL, such as https://llm.example.com/v1'
  }
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))) {
    return 'Use https; plain http only on this machine (localhost)'
  }
  if (url.username !== '' || url.password !== '' || url.href.includes('?') || url.href.includes('#')) {
    return 'Leave the login, query and fragment out of the base URL'
  }
  return null
}

/** The URL as the parser read it, so what is checked is what is stored, without trailing slashes. */
function normalised(value: string): string {
  const href = new URL(value).href
  let end = href.length
  while (end > 0 && href[end - 1] === '/') {
    end -= 1
  }
  return href.slice(0, end)
}

/** An OpenAI-compatible base URL, https or http to localhost, stored as the parser read it. */
export const providerBaseUrl = z
  .string()
  .trim()
  .max(500)
  .superRefine((value, ctx) => {
    const problem = eaBaseUrlProblem(value)
    if (problem !== null) {
      ctx.addIssue({ code: 'custom', message: problem })
    }
  })
  .transform(normalised)

/** The provider as the user saves or tests it; an empty key keeps the saved one for the same host. */
export const eaProviderInput = z
  .strictObject({
    kind: z.enum(EA_PROVIDER_KINDS),
    api: z.enum(EA_MODEL_APIS),
    base_url: providerBaseUrl.nullish(),
    model: z.string().trim().regex(PROVIDER_MODEL, 'Give the model or deployment name as the provider names it'),
    effort: z.enum(EA_EFFORTS),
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
  .transform(({ base_url: url, key, ...rest }) => ({
    ...rest,
    base_url: rest.kind === 'endpoint' ? (url ?? null) : null,
    key: key === undefined || key === '' ? null : key,
  }))
export type EaProviderInput = z.input<typeof eaProviderInput>
export type EaProviderRequest = z.output<typeof eaProviderInput>

/** The host a provider's model requests and key go to. */
export const eaProviderHost = (provider: Pick<EaProvider, 'kind' | 'base_url'>): string =>
  provider.kind === 'openai' || provider.base_url === null ? OPENAI_API_HOST : new URL(provider.base_url).host
