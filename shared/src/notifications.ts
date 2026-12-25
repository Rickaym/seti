import { z } from 'zod'
import { attentionTiersInput, type AttentionTiers } from './attention.js'
import { needsYou, type TaskDisplayStatus, type TaskStatus } from './tasks.js'
import { announcesFinished, type TurnOrigin } from './turn-origin.js'
import { workspaceId } from './workspaces.js'

/** What a push is about: a turn that ended, a state that waits on the user, or an EA item. */
export const NOTIFY_KINDS = ['finished', 'needs_you', 'ea'] as const
export type NotifyKind = (typeof NOTIFY_KINDS)[number]
/** What an agent's own push is about. */
export type AgentNotifyKind = Exclude<NotifyKind, 'ea'>

/** What a finished turn's toast and push say when the turn left no words to quote. */
export const NO_CLOSING_LINE = 'Ended its turn without a reply'

/**
 * What an agent's state asks of the user, for every surface: needs you whatever started its turn,
 * Finished for an idle agent whose turn the user started or took part in, or nothing.
 */
export function turnAttention(
  status: TaskStatus,
  shown: TaskDisplayStatus,
  origin: TurnOrigin | null,
): AgentNotifyKind | null {
  if (needsYou(status) || needsYou(shown)) {
    return 'needs_you'
  }
  return status === 'idle' && shown !== 'running' && announcesFinished(origin) ? 'finished' : null
}

/** Where each attention tier reaches the user, for every device. */
export type NotificationSettings = AttentionTiers & {
  finished?: 'silent' | 'brief' | 'notify'
  failures?: boolean
}

export const notificationSettingsInput = attentionTiersInput.extend({
  finished: z.enum(['silent', 'brief', 'notify']).optional(),
  failures: z.boolean().optional(),
})

/** A browser's own id for itself, which it keeps in storage and sends with its subscription. */
export const deviceId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, 'A device id is 8 to 64 letters, digits, hyphens or underscores')

/** A browser's PushSubscription as its toJSON gives it. */
export const pushSubscriptionInput = z.object({
  endpoint: z.url().max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(256),
    auth: z.string().min(1).max(64),
  }),
})

export const pushDeviceInput = z.object({
  subscription: pushSubscriptionInput,
  /** How the settings page names the device, such as Chrome on Mac. */
  label: z.string().trim().min(1).max(80),
})
export type PushDeviceInput = z.input<typeof pushDeviceInput>

export const pushDeviceParams = z.object({ device_id: deviceId })

/** What a device is notified about: the workspace it has open, and whether it keeps to it. */
export interface NotifyScope {
  /** The workspace the device shows; null until it reports one, which counts as every workspace. */
  workspace_id: string | null
  /** True notifies the device only about agents in its open workspace. */
  workspace_only: boolean
  requests?: boolean
  private_requests?: boolean
  all_requests?: boolean
}

/** A device Seti has not heard from: it has no open workspace, so it hears about every agent. */
export const DEFAULT_NOTIFY_SCOPE: NotifyScope = Object.freeze({ workspace_id: null, workspace_only: true })

/** A device reports the workspace it shows, or changes whether its notifications keep to it. */
export const notifyScopeInput = z.object({
  workspace_id: workspaceId.optional(),
  workspace_only: z.boolean().optional(),
  requests: z.boolean().optional(),
  private_requests: z.boolean().optional(),
  all_requests: z.boolean().optional(),
})
export type NotifyScopeInput = z.input<typeof notifyScopeInput>

/**
 * Whether a device with this scope is notified about an agent in `agentWorkspace`. Null is a
 * notice about no one agent, such as a mod's or the EA's own, which every device gets.
 */
export const hearsWorkspace = (scope: NotifyScope, agentWorkspace: string | null): boolean =>
  agentWorkspace === null ||
  !scope.workspace_only ||
  scope.workspace_id === null ||
  scope.workspace_id === agentWorkspace

const FOCUS_AGENTS_MAX = 64

/** What a visible Seti page shows; `active` while its window also has focus. */
export const notificationFocusInput = z.object({
  device_id: deviceId,
  agents: z.array(z.string().trim().min(1).max(100)).max(FOCUS_AGENTS_MAX),
  active: z.boolean(),
})
export type NotificationFocusInput = z.input<typeof notificationFocusInput>

/** Leave out the device to send the test to every device. */
export const testNotificationInput = z.object({ request: z.boolean().optional(), device_id: deviceId.optional() })

/** A device that receives push notifications, never its endpoint or keys. */
export interface PushDevice {
  endpoint_hash?: string
  device_id: string
  label: string
  created_at: string
  /** When its push service last took a notification for it. */
  delivered_at: string | null
  /** When its push service last refused a notification, or Seti could not reach it. */
  failed_at: string | null
  /** The start of the failures since its last delivery; null while pushes get through. */
  failing_since: string | null
  /** Why the last push failed, in plain words with the push service's status code. */
  last_error: string | null
  /** When a Seti page on the device was last open. */
  seen_at: string | null
}

/** Every device's push failing this long turns the status bar's health to a warning. */
export const PUSH_FAILING_AFTER_MS = 24 * 60 * 60 * 1000

/** Whether push reaches any device: failing once every device has failed for a day. */
export interface PushHealth {
  level: 'ok' | 'failing'
  /** Since when every device has failed, while failing. */
  failing_since: string | null
  /** The newest failure's reason, while failing. */
  last_error: string | null
}

export const PUSH_OK: PushHealth = Object.freeze({ level: 'ok', failing_since: null, last_error: null })

/** Failing when there are devices, and each has failed without a delivery for a day or more. */
export function pushHealthOf(devices: readonly PushDevice[], at: number): PushHealth {
  const since = devices.map((device) => device.failing_since)
  if (since.length === 0 || since.some((when) => when === null || at - Date.parse(when) < PUSH_FAILING_AFTER_MS)) {
    return PUSH_OK
  }
  const newest = [...devices].sort((a, b) => (b.failed_at ?? '').localeCompare(a.failed_at ?? ''))[0]
  const latest = since.reduce<string>((max, when) => (when !== null && when > max ? when : max), '')
  return { level: 'failing', failing_since: latest, last_error: newest?.last_error ?? null }
}

export interface NotificationStatus {
  /** The key browsers subscribe with; null when Seti cannot send push, as without its secret key. */
  public_key: string | null
  settings: NotificationSettings
  devices: PushDevice[]
}

/** What one device's push service answered a push. */
export interface PushAnswer {
  device_id: string
  label: string
  delivered: boolean
  /** The push service's HTTP status; null when Seti could not reach it. */
  status: number | null
  /** The answer in plain words. */
  reason: string
}

export interface TestNotificationResult {
  sent: number
  failed: number
  answers: PushAnswer[]
}

/** What a push carries to the service worker; `url` opens the agent. */
export interface NotificationPayload {
  title: string
  body: string
  /** The agent's id, so a newer notification of the agent replaces an older one. */
  tag: string
  url: string
  /** A mod's own kinds are `<mod>.<kind>`; mod_ask asks the user to allow something. */
  kind: NotifyKind | 'test' | 'mod_ask' | 'mod_update' | 'disk' | 'signin' | 'runtime' | `${string}.${string}`
  /** Agents that need the user as it was sent, for the app icon; a test push leaves it out. */
  badge?: number
}

/** Where a notification about the agent opens Seti. */
export const agentUrl = (taskId: string) => `/#agents/${encodeURIComponent(taskId)}`
