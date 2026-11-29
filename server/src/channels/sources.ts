import type { WebhookSourceHandler } from '@seti/mod-api'
import {
  CORE_POLLER_TEMPLATE,
  CORE_WEBHOOK_SOURCE,
  isRecord,
  modScoped,
  Registry,
  senderHeader,
  SERVICE_ICON_KEYS,
  WEBHOOK_SENDERS,
  type ModWebhookSource,
  type PollerTemplateInfo,
  type WebhookSender,
  type WebhookSourceInfo,
} from '@seti/shared'
import { decodeJson, parseJsonText } from './payload.js'
import { genericPreset } from './preset-generic.js'
import { senderAdapter } from './sender-adapter.js'
import { lazyJson, textAtPath, verifyToken } from './sender-verify.js'
import { hmacHex, verifyHmac } from './signature.js'
import type { WebhookPresetAdapter, WebhookRequest } from './types.js'

/** A sender a webhook can take: what the user reads about it, and how Seti verifies and reads it. */
export interface WebhookSource {
  info: WebhookSourceInfo
  adapter: WebhookPresetAdapter
}

/** Senders webhooks take now: Seti's generic one and those of mods that are on. */
export const webhookSources = new Registry<WebhookSource>('webhook source', (source) => source.info.id)

/** Scripts a new poller can start from: Seti's blank one and those of mods that are on. */
export const pollerTemplates = new Registry<PollerTemplateInfo>('poller template', (template) => template.id)

webhookSources.register({
  info: {
    id: CORE_WEBHOOK_SOURCE,
    mod: null,
    label: 'Seti signature',
    description: 'Any JSON sender. Sign the body with HMAC-SHA256, or send the secret as a bearer token.',
    signature: 'X-Seti-Signature',
    secret: 'generated',
    kinds: [],
    setup:
      'The sender posts JSON to the URL and signs each request with X-Seti-Signature: sha256= and the hex ' +
      'HMAC-SHA256 of the body, keyed with the secret; a sender that cannot sign sends ' +
      'Authorization: Bearer and the secret instead.',
    icon: null,
    secret_label: 'Secret',
    steps: [],
  },
  adapter: genericPreset,
})

/** A catalog sender as the user reads it. */
const catalogInfo = (sender: WebhookSender): WebhookSourceInfo => ({
  id: sender.id,
  mod: null,
  label: sender.title,
  description: sender.description,
  signature: senderHeader(sender.definition),
  secret: sender.definition.secret,
  kinds: [...sender.kinds],
  setup: sender.steps.join(' '),
  icon: sender.icon,
  secret_label: sender.secret_label,
  steps: [...sender.steps],
})

for (const sender of WEBHOOK_SENDERS) {
  webhookSources.register({ info: catalogInfo(sender), adapter: senderAdapter(sender.title, sender.definition) })
}

pollerTemplates.register({
  id: CORE_POLLER_TEMPLATE,
  mod: null,
  label: 'Blank',
  description: 'An empty poll function to write from scratch.',
  script: `export default async function poll({ fetch, parseFeed, log, state, since }) {
  return []
}
`,
})

/** A mod's webhook source as the user reads it, from its manifest alone. */
export const modWebhookInfo = (mod: string, declared: ModWebhookSource): WebhookSourceInfo => ({
  id: modScoped(mod, declared.id),
  mod,
  label: declared.title,
  description: declared.description,
  signature: declared.signature.header,
  secret: declared.secret,
  kinds: [...declared.kinds],
  setup: declared.setup,
  icon: SERVICE_ICON_KEYS.find((key) => key === declared.id) ?? null,
  secret_label: declared.secretLabel ?? (declared.secret === 'sender' ? 'Client secret' : 'Secret'),
  steps: [...declared.steps],
})

const FORM = /^application\/x-www-form-urlencoded\b/i

/** JSON, or a form whose payload field holds the JSON. */
function decodeForm(request: WebhookRequest): ReturnType<WebhookPresetAdapter['decode']> {
  if (!FORM.test(request.headers.get('content-type') ?? '')) {
    return decodeJson(request)
  }
  const payload = new URLSearchParams(request.body.toString('utf8')).get('payload')
  return payload === null ? { ok: false, status: 400, reason: 'form body has no payload' } : parseJsonText(payload)
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Checks a delivery's signature, or its token for a sender that cannot sign. */
function modVerify({ scheme, header, prefix }: ModWebhookSource['signature']): WebhookPresetAdapter['verify'] {
  if (scheme === 'hmac') {
    return (request, secret) => verifyHmac(request.headers.get(header), prefix, request.body, secret)
  }
  return (request, secret) => {
    const value = request.headers.get(header)?.trim() ?? ''
    return value === '' ? { ok: false, reason: 'missing signature' } : verifyToken(value, prefix, secret)
  }
}

/** The sender's own id for a delivery, from the header or body field the manifest names. */
function modDeliveryId(declared: ModWebhookSource): WebhookPresetAdapter['deliveryId'] {
  const { delivery, deliveryField } = declared
  if (deliveryField !== undefined) {
    return ({ body }) => {
      const id = textAtPath(lazyJson(body)(), deliveryField)
      return id === '' ? null : id
    }
  }
  return ({ headers }) => (delivery === undefined ? null : headers.get(delivery))
}

/** A sample body with its delivery id field set to the nonce, so each test is a new delivery. */
function stamped(body: string, field: string | undefined, nonce: string): string {
  if (field === undefined) {
    return body
  }
  const parsed = parseJsonText(body)
  const keys = field.split('.')
  const last = keys.pop() ?? field
  let target: unknown = parsed.ok ? parsed.payload : null
  for (const key of keys) {
    target = isRecord(target) ? target[key] : null
  }
  if (!parsed.ok || !isRecord(target)) {
    return body
  }
  target[last] = nonce
  return JSON.stringify(parsed.payload)
}

/** The header a sample carries its signature or token in, as the sender would send it. */
function signedValue({ scheme, prefix }: ModWebhookSource['signature'], secret: string, body: string) {
  return `${prefix}${scheme === 'token' ? secret : hmacHex(secret, body)}`
}

/**
 * How Seti verifies, identifies, decodes and signs samples for a mod's webhook source, from its
 * manifest alone, so the mod's code never sees the secret and reads only a verified body.
 */
export function modWebhookChecks(
  declared: ModWebhookSource,
  sample: WebhookSourceHandler['sample'],
): Omit<WebhookPresetAdapter, 'parse'> {
  const { header } = declared.signature
  return {
    verify: modVerify(declared.signature),
    deliveryId: modDeliveryId(declared),
    decode: declared.formPayload ? decodeForm : decodeJson,
    sample: (secret, nonce) => {
      const given = sample()
      const body = stamped(given.body, declared.deliveryField, nonce)
      const { headers } = given
      const signed = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]))
      if (declared.delivery !== undefined) {
        signed[declared.delivery.toLowerCase()] = nonce
      }
      signed[header.toLowerCase()] = signedValue(declared.signature, secret, body)
      return { headers: signed, body }
    },
  }
}

/** The headers a mod's parser reads: a token sender's header holds the secret itself. */
function withoutToken(headers: Headers, signature: ModWebhookSource['signature']): Headers {
  if (signature.scheme === 'hmac') {
    return headers
  }
  const kept = new Headers(headers)
  kept.delete(signature.header)
  return kept
}

/** How Seti verifies and reads a bundled mod's webhook source, with its server half's parser. */
export function modWebhookAdapter(
  name: string,
  declared: ModWebhookSource,
  handler: WebhookSourceHandler,
): WebhookPresetAdapter {
  return {
    ...modWebhookChecks(declared, handler.sample),
    parse: (payload, headers) => {
      try {
        return handler.parse(payload, withoutToken(headers, declared.signature))
      } catch (e) {
        return { kind: 'ignore', reason: `the ${name} mod could not read it: ${errorText(e)}` }
      }
    },
  }
}
