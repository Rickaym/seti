import { deviceLabel, type NotificationStatus, type PushDeviceInput } from '@seti/shared'
import { apiDelete, apiPut } from '@/api'
import { deviceId } from '@/lib/device'
import { needsHomeScreen } from '@/lib/ios'
import { withStepUp } from '@/lib/passkeys'

/** Why this browser cannot take push notifications, or null when it can ask for them. */
export type PushBlocker = 'unsupported' | 'ios-browser' | 'denied'

const READY_TIMEOUT_MS = 10_000

export function pushBlocker(): PushBlocker | null {
  if (needsHomeScreen()) {
    return 'ios-browser'
  }
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  if (!supported) {
    return 'unsupported'
  }
  return Notification.permission === 'denied' ? 'denied' : null
}

/** This browser's push service subscription, through the service worker that shows the pushes. */
async function registration(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_resolve, reject) => {
    setTimeout(() => {
      reject(new Error('The Seti service worker is not running; reload and try again'))
    }, READY_TIMEOUT_MS)
  })
  return Promise.race([navigator.serviceWorker.ready, timeout])
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey
  if (key === null) {
    return false
  }
  const ours = keyBytes(publicKey)
  const theirs = new Uint8Array(key)
  return theirs.length === ours.length && theirs.every((byte, index) => byte === ours[index])
}

const expired = (subscription: PushSubscription) =>
  typeof subscription.expirationTime === 'number' && subscription.expirationTime <= Date.now()

export type LocalPush = 'missing' | 'expired' | 'changed key' | 'changed endpoint' | 'active' | 'unavailable'

/** Inspection never prompts, subscribes or sends a browser endpoint to the server. */
export async function inspectPush(publicKey: string | null, endpointHash?: string): Promise<LocalPush> {
  try {
    const current = await navigator.serviceWorker.getRegistration()
    const subscription = await current?.pushManager.getSubscription()
    if (!subscription) {
      return 'missing'
    }
    if (expired(subscription)) {
      return 'expired'
    }
    if (publicKey !== null && !sameKey(subscription, publicKey)) {
      return 'changed key'
    }
    if (endpointHash !== undefined) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint))
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
      if (hash !== endpointHash) {
        return 'changed endpoint'
      }
    }
    return 'active'
  } catch {
    return 'unavailable'
  }
}

function deviceInput(subscription: PushSubscription): PushDeviceInput {
  const json = subscription.toJSON()
  return {
    subscription: {
      endpoint: subscription.endpoint,
      keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
    },
    label: deviceLabel(navigator.userAgent),
  }
}

/** Asks for permission, subscribes with Seti's key and saves the subscription for this device. */
export async function enablePush(publicKey: string, renew = false): Promise<NotificationStatus> {
  // Safari asks only within the tap, so nothing may be awaited before this.
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Notifications are blocked for Seti in this browser')
  }
  const { pushManager } = await registration()
  let existing = await pushManager.getSubscription()
  if (existing !== null && (renew || expired(existing) || !sameKey(existing, publicKey))) {
    await existing.unsubscribe()
    existing = null
  }
  const subscription =
    existing ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
  const input = deviceInput(subscription)
  return withStepUp(async () => apiPut<NotificationStatus>(`/notifications/devices/${deviceId()}`, input))
}

/** Forgets this device on the server and drops the browser's subscription. */
export async function disablePush(): Promise<void> {
  await withStepUp(async () => apiDelete(`/notifications/devices/${deviceId()}`))
  if ('serviceWorker' in navigator) {
    const current = await navigator.serviceWorker.getRegistration()
    await (await current?.pushManager.getSubscription())?.unsubscribe()
  }
}
