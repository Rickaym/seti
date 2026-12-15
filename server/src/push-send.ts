import { createHash } from 'node:crypto'
import { stripMarkdown, VAPID_KEYS_SECRET, type NotificationPayload, type PushAnswer } from '@seti/shared'
import { generateRequestDetails, generateVAPIDKeys, type Urgency } from 'web-push'
import { audit } from './audit.js'
import { PUBLIC_ACCESS, PUSH_LOOPBACK } from './config.js'
import { now } from './db.js'
import { errorText } from './error-text.js'
import { sealedSecrets, secret, SecretUnreadableError } from './secrets.js'
import { pushDevices, type PushRecipient, type PushTarget } from './store/notifications.js'

/** Push services of the browsers Seti runs in; a subscription elsewhere is refused. */
const PUSH_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com']

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

const SEND_TIMEOUT_MS = 10_000
const SUBJECT = PUBLIC_ACCESS?.origin ?? 'mailto:seti@localhost'

interface VapidKeys {
  publicKey: string
  privateKey: string
}

let keys: VapidKeys | null = null

function readKeys(text: string): VapidKeys {
  const parsed: unknown = JSON.parse(text)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('publicKey' in parsed) ||
    !('privateKey' in parsed) ||
    typeof parsed.publicKey !== 'string' ||
    typeof parsed.privateKey !== 'string'
  ) {
    throw new Error('The stored push keys are not a key pair')
  }
  return { publicKey: parsed.publicKey, privateKey: parsed.privateKey }
}

/** The sealed key pair; one a new store key cannot open is dropped, so Seti makes another. */
async function storedKeys(): Promise<string | null> {
  try {
    return await secret(VAPID_KEYS_SECRET)
  } catch (e) {
    if (!(e instanceof SecretUnreadableError)) {
      throw e
    }
    process.stderr.write('notifications: the push keys no longer open; making a new pair\n')
    await sealedSecrets.remove(VAPID_KEYS_SECRET)
    return null
  }
}

/** The push key pair, made and sealed in the secret store the first time it is needed. */
export async function vapidKeys(): Promise<VapidKeys> {
  if (keys !== null) {
    return keys
  }
  const stored = await storedKeys()
  if (stored !== null) {
    keys = readKeys(stored)
    return keys
  }
  const made = generateVAPIDKeys()
  const saved = await sealedSecrets.putIfAbsent(VAPID_KEYS_SECRET, JSON.stringify(made))
  keys = saved ? made : readKeys((await secret(VAPID_KEYS_SECRET)) ?? '')
  return keys
}

/** Makes the push keys at startup, so the first device need not wait; push stays off on failure. */
export async function preparePush(): Promise<void> {
  try {
    await vapidKeys()
  } catch (e) {
    process.stderr.write(`notifications: push is off: ${errorText(e)}\n`)
  }
}

export async function publicKey(): Promise<string | null> {
  try {
    return (await vapidKeys()).publicKey
  } catch {
    return null
  }
}

/** Why Seti refuses to push to the endpoint, or null when it is a known push service. */
export function endpointProblem(endpoint: string): string | null {
  const url = new URL(endpoint)
  if (PUSH_LOOPBACK && LOOPBACK_HOSTS.has(url.hostname)) {
    return null
  }
  if (url.protocol !== 'https:') {
    return 'A push endpoint must be https'
  }
  const host = url.hostname.toLowerCase()
  const known = PUSH_HOSTS.some((service) => host === service || host.endsWith(`.${service}`))
  return known ? null : `${host} is not a push service Seti sends to`
}

export interface Delivery {
  ttl: number
  urgency: Urgency
  topic: string
}

/** A push service topic: at most 32 URL-safe characters, so a UUID loses its hyphens. */
export function topicOf(id: string): string {
  const plain = id.replace(/[^A-Za-z0-9]/g, '')
  return plain.length <= 32 ? plain : createHash('sha256').update(id).digest('base64url').slice(0, 32)
}

export function request(target: PushTarget, payload: NotificationPayload, pair: VapidKeys, delivery: Delivery) {
  return generateRequestDetails(target, JSON.stringify(payload), {
    vapidDetails: { subject: SUBJECT, publicKey: pair.publicKey, privateKey: pair.privateKey },
    TTL: delivery.ttl,
    urgency: delivery.urgency,
    topic: delivery.topic,
    contentEncoding: 'aes128gcm',
  })
}

const GONE = new Set([404, 410])

/** What a push service's status code means, in plain words. */
function statusReason(status: number): string {
  const code = `(${String(status)})`
  if (status >= 200 && status < 300) {
    return `The push service took it ${code}`
  }
  if (GONE.has(status)) {
    return `The push service no longer knows this device ${code}, so Seti stopped pushing to it`
  }
  if (status === 401 || status === 403) {
    return `The push service refused Seti's key ${code}; turn push off and on again on the device`
  }
  if (status === 413) {
    return `The notification was too large for the push service ${code}`
  }
  if (status === 429) {
    return `The push service asked Seti to send less ${code}`
  }
  return status >= 500
    ? `The push service had a problem ${code}; the next notification tries again`
    : `The push service refused the notification ${code}`
}

/** Why the request never got an answer; the error's code, never the endpoint. */
function unreachable(e: unknown, host: string): string {
  const cause = e instanceof Error && e.cause instanceof Error ? e.cause : null
  const code = cause !== null && 'code' in cause && typeof cause.code === 'string' ? cause.code : null
  const timedOut = e instanceof Error && e.name === 'TimeoutError'
  const why = timedOut ? 'no answer in 10 s' : (code ?? 'the connection failed')
  return `Seti could not reach ${host}: ${why}`
}

async function forget(target: PushRecipient, status: number): Promise<void> {
  const label = await pushDevices.removeEndpoint(target.device_id, target.endpoint)
  if (label === null) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'system.notifications_changed',
    subject_type: 'system',
    summary: `Push notifications ended for ${label}: its push service no longer knows it (${String(status)})`,
    detail: { device: label, status },
  })
}

async function post(target: PushRecipient, payload: NotificationPayload, delivery: Delivery): Promise<Response> {
  const details = request(target, payload, await vapidKeys(), delivery)
  return fetch(details.endpoint, {
    method: 'POST',
    headers: details.headers,
    body: new Uint8Array(details.body),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  })
}

/**
 * Sends one push and keeps the push service's answer on the device. A subscription the service
 * no longer knows is dropped and audited, so the settings page shows the device needs push again.
 */
async function deliver(target: PushRecipient, payload: NotificationPayload, delivery: Delivery): Promise<PushAnswer> {
  const host = new URL(target.endpoint).hostname
  const answer = (status: number | null, reason: string, delivered = false): PushAnswer => ({
    device_id: target.device_id,
    label: target.label,
    delivered,
    status,
    reason,
  })
  let res: Response
  try {
    res = await post(target, payload, delivery)
  } catch (e) {
    const reason = unreachable(e, host)
    process.stderr.write(`notifications: ${reason}\n`)
    await pushDevices.failed(target.device_id, target.endpoint, now(), reason)
    return answer(null, reason)
  }
  const reason = statusReason(res.status)
  if (res.ok) {
    await pushDevices.delivered(target.device_id, target.endpoint, now())
    return answer(res.status, reason, true)
  }
  process.stderr.write(`notifications: ${host} answered ${String(res.status)}\n`)
  await (GONE.has(res.status)
    ? forget(target, res.status)
    : pushDevices.failed(target.device_id, target.endpoint, now(), reason))
  return answer(res.status, reason)
}

/** Sends to each device, its title and body as plain text since the device draws them. */
export async function deliverAll(
  targets: readonly PushRecipient[],
  payload: NotificationPayload,
  delivery: Delivery,
): Promise<PushAnswer[]> {
  const plain = { ...payload, title: stripMarkdown(payload.title), body: stripMarkdown(payload.body) }
  return Promise.all(targets.map(async (target) => deliver(target, plain, delivery)))
}

export const deliveredCount = (answers: readonly PushAnswer[]) => answers.filter((answer) => answer.delivered).length
