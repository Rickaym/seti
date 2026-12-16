import { Readable } from 'node:stream'
import { eaProviderHost, OPENAI_API_HOST, type EaProviderRequest, type EaProviderTest } from '@seti/shared'
import { errorText } from './error-text.js'
import { scrubSummary } from './scrub.js'

const PROBE_TIMEOUT_MS = 20_000
const ANSWER_MAX = 8_000
const REDACTED = '[redacted]'

type Probed = Pick<EaProviderRequest, 'kind' | 'api' | 'base_url' | 'model' | 'effort'>

/** The one request the EA's own start check makes: a short answer from the model at its effort. */
function probeRequest(provider: Probed): { url: string; body: object } {
  const base = provider.base_url ?? `https://${OPENAI_API_HOST}/v1`
  const effort = provider.effort === 'default' ? null : provider.effort
  if (provider.api === 'responses') {
    const reasoning = effort === null ? {} : { reasoning: { effort } }
    return {
      url: `${base}/responses`,
      body: { model: provider.model, input: 'Say OK.', max_output_tokens: 16, store: false, ...reasoning },
    }
  }
  const reasoning = effort === null ? {} : { reasoning_effort: effort }
  return {
    url: `${base}/chat/completions`,
    body: {
      model: provider.model,
      messages: [{ role: 'user', content: 'Say OK.' }],
      max_completion_tokens: 16,
      ...reasoning,
    },
  }
}

/** The provider's own words for a refusal: its error message when it sent JSON, else the text. */
export function refusalOf(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } | string | null; message?: unknown } | null
    const error = parsed?.error
    const message = typeof error === 'object' && error !== null ? error.message : (error ?? parsed?.message)
    if (typeof message === 'string' && message !== '') {
      return message
    }
  } catch {
    return text
  }
  return text
}

/** The first ANSWER_MAX bytes of an answer, read no further, as text. */
export async function headOf(res: Response): Promise<string> {
  if (res.body === null) {
    return ''
  }
  const stream = Readable.fromWeb(res.body)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk as Uint8Array)
    chunks.push(bytes)
    size += bytes.length
    if (size >= ANSWER_MAX) {
      stream.destroy()
      break
    }
  }
  return Buffer.concat(chunks).toString('utf8').slice(0, ANSWER_MAX)
}

/** The text with the key and anything else that looks like a credential taken out, on one line. */
export const scrubbedOf = (text: string, key: string) =>
  scrubSummary(key.length >= 4 ? text.replaceAll(key, REDACTED) : text)

/** Asks the provider for one short answer with the key; says what it answered, key scrubbed. */
export async function probeProvider(provider: Probed, key: string, fetcher = fetch): Promise<EaProviderTest> {
  const host = eaProviderHost(provider)
  const { url, body } = probeRequest(provider)
  try {
    const res = await fetcher(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    const text = await headOf(res)
    if (res.ok) {
      return { ok: true, message: `${provider.model} answered at ${host}` }
    }
    const said = refusalOf(text)
    const refusal = said === '' ? res.statusText : said
    return { ok: false, message: scrubbedOf(`${host} answered ${String(res.status)}: ${refusal}`, key) }
  } catch (e) {
    return { ok: false, message: scrubbedOf(`${host} could not be reached: ${errorText(e)}`, key) }
  }
}
