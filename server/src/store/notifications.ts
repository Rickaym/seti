import {
  notificationSettingsInput,
  DEFAULT_NOTIFY_SCOPE,
  DEFAULT_TIERS,
  type NotifyScope,
  type NotifyScopeInput,
  type NotificationSettings,
  type PushDevice,
} from '@seti/shared'
import { now, sql, transaction, type Db } from '../db.js'

/** A device's push subscription as web-push takes it. */
export interface PushTarget {
  device_id: string
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** A device Seti pushes to, with the name the settings page gives it. */
export type PushRecipient = PushTarget & { label: string }

interface DeviceRecord {
  device_id: string
  endpoint: string
  p256dh: string
  auth: string
  label: string
}

const recipient = (row: DeviceRecord): PushRecipient => ({
  device_id: row.device_id,
  endpoint: row.endpoint,
  keys: { p256dh: row.p256dh, auth: row.auth },
  label: row.label,
})

/** The device's row is held by another browser session than the one writing it. */
class HeldElsewhere extends Error {}

async function putIn(tx: Db, device: PushRecipient, sessionId: string | null, ownOnly: boolean) {
  const at = now()
  await tx`DELETE FROM push_device WHERE endpoint = ${device.endpoint} AND device_id <> ${device.device_id}`
  const saved = await tx`INSERT INTO push_device (device_id, endpoint, p256dh, auth, label, created_at, updated_at,
      seen_at, session_id)
    VALUES (${device.device_id}, ${device.endpoint}, ${device.keys.p256dh}, ${device.keys.auth},
      ${device.label}, ${at}, ${at}, ${at}, ${sessionId})
    ON CONFLICT (device_id) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh,
      auth = excluded.auth, label = excluded.label, updated_at = excluded.updated_at,
      seen_at = excluded.seen_at, session_id = excluded.session_id,
      delivered_at = CASE WHEN push_device.endpoint = excluded.endpoint THEN push_device.delivered_at END,
      failed_at = CASE WHEN push_device.endpoint = excluded.endpoint THEN push_device.failed_at END,
      failing_since = CASE WHEN push_device.endpoint = excluded.endpoint THEN push_device.failing_since END,
      last_error = CASE WHEN push_device.endpoint = excluded.endpoint THEN push_device.last_error END
    WHERE NOT ${ownOnly}::boolean OR push_device.session_id IS NOT DISTINCT FROM ${sessionId}::text
    RETURNING device_id`
  if (saved.length === 0) {
    throw new HeldElsewhere()
  }
}

export const pushDevices = {
  list: async (): Promise<PushDevice[]> =>
    sql<PushDevice[]>`SELECT device_id, label, created_at, delivered_at, failed_at, failing_since, last_error,
        seen_at, encode(sha256(convert_to(endpoint, 'UTF8')), 'hex') AS endpoint_hash
      FROM push_device ORDER BY created_at, device_id`,
  targets: async (): Promise<PushRecipient[]> =>
    (
      await sql<DeviceRecord[]>`SELECT device_id, endpoint, p256dh, auth, label FROM push_device
        ORDER BY created_at, device_id`
    ).map(recipient),
  /**
   * Saves the subscription; an endpoint another device held moves here, a new one starts over.
   * `sessionId` is the browser session that turned it on, whose end turns it off again. With
   * `ownOnly`, a row another session holds is left alone and the answer is false.
   */
  put: async (device: PushRecipient, sessionId: string | null = null, ownOnly = false): Promise<boolean> => {
    try {
      await transaction(async (tx) => putIn(tx, device, sessionId, ownOnly))
    } catch (e) {
      if (e instanceof HeldElsewhere) {
        return false
      }
      throw e
    }
    return true
  },
  /** The browser session that turned the device's push on; undefined when it has none saved. */
  sessionOf: async (deviceId: string): Promise<string | null | undefined> =>
    (await sql<{ session_id: string | null }[]>`SELECT session_id FROM push_device WHERE device_id = ${deviceId}`).at(0)
      ?.session_id,
  /**
   * Removes the device's subscription and returns its label, or null when it had none. With
   * `ownOnly`, only a row `sessionId` holds goes.
   */
  remove: async (deviceId: string, sessionId: string | null = null, ownOnly = false): Promise<string | null> =>
    (
      await sql<{ label: string }[]>`DELETE FROM push_device WHERE device_id = ${deviceId}
        AND (NOT ${ownOnly}::boolean OR session_id IS NOT DISTINCT FROM ${sessionId}::text) RETURNING label`
    ).at(0)?.label ?? null,
  /** Drops a subscription the push service no longer knows, unless the device subscribed again. */
  removeEndpoint: async (deviceId: string, endpoint: string): Promise<string | null> =>
    (
      await sql<{ label: string }[]>`DELETE FROM push_device WHERE device_id = ${deviceId}
        AND endpoint = ${endpoint} RETURNING label`
    ).at(0)?.label ?? null,
  /** The push service took a notification for the subscription. */
  delivered: async (deviceId: string, endpoint: string, at: string): Promise<void> => {
    await sql`UPDATE push_device SET delivered_at = ${at}, failing_since = NULL
      WHERE device_id = ${deviceId} AND endpoint = ${endpoint}`
  },
  /** The push service refused a notification for the subscription, or was out of reach. */
  failed: async (deviceId: string, endpoint: string, at: string, reason: string): Promise<void> => {
    await sql`UPDATE push_device SET failed_at = ${at}, last_error = ${reason},
        failing_since = COALESCE(failing_since, ${at})
      WHERE device_id = ${deviceId} AND endpoint = ${endpoint}`
  },
  /** A Seti page on the device is open. */
  seen: async (deviceId: string, at: string): Promise<void> => {
    await sql`UPDATE push_device SET seen_at = ${at} WHERE device_id = ${deviceId}`
  },
}

type StoredScope = NotifyScope & { preferences: Pick<NotifyScope, 'requests' | 'private_requests' | 'all_requests'> }
type ScopeRow = StoredScope & { device_id: string }

const scopeOf = (row: StoredScope | undefined): NotifyScope =>
  row === undefined
    ? DEFAULT_NOTIFY_SCOPE
    : { ...row.preferences, workspace_id: row.workspace_id, workspace_only: row.workspace_only }

/** The ids of the agents whose turn ended after `since`, whatever changed on them later. */
export async function turnEndedSince(since: string): Promise<Set<string>> {
  const rows = await sql<{ id: string }[]>`SELECT id FROM task WHERE turn_ended_at > ${since}`
  return new Set(rows.map((row) => row.id))
}

export const notifyScopes = {
  get: async (deviceId: string): Promise<NotifyScope> =>
    scopeOf(
      (
        await sql<
          StoredScope[]
        >`SELECT workspace_id, workspace_only, preferences FROM notify_scope WHERE device_id = ${deviceId}`
      ).at(0),
    ),
  /** Every device's scope by its id; a device with no entry has the default. */
  all: async (): Promise<Map<string, NotifyScope>> => {
    const rows = await sql<ScopeRow[]>`SELECT device_id, workspace_id, workspace_only, preferences FROM notify_scope`
    return new Map(rows.map((row) => [row.device_id, scopeOf(row)]))
  },
  /** Saves what the change names and keeps the rest; returns the device's scope after it. */
  set: async (deviceId: string, change: NotifyScopeInput): Promise<NotifyScope> => {
    const workspace = change.workspace_id ?? null
    const only = change.workspace_only ?? null
    const { requests, all_requests, private_requests } = change
    const prefs = Object.fromEntries(
      Object.entries({ requests, all_requests, private_requests }).filter(([, v]) => v !== undefined),
    ) as Record<string, boolean>
    const rows = await sql<StoredScope[]>`
      INSERT INTO notify_scope (device_id, workspace_id, workspace_only, preferences, updated_at)
      VALUES (${deviceId}, ${workspace}, COALESCE(${only}::boolean, true), ${sql.json(prefs)}, ${now()})
      ON CONFLICT (device_id) DO UPDATE SET
        preferences = notify_scope.preferences || excluded.preferences,
        workspace_id = COALESCE(${workspace}::text, notify_scope.workspace_id),
        workspace_only = COALESCE(${only}::boolean, notify_scope.workspace_only),
        updated_at = excluded.updated_at
      RETURNING workspace_id, workspace_only, preferences`
    return scopeOf(rows.at(0))
  },
}

/** Stored tiers over the defaults; a value this release does not know falls back to its default. */
function tiersOf(stored: unknown): NotificationSettings {
  const parsed = notificationSettingsInput.safeParse(stored)
  const known = parsed.success ? parsed.data : {}
  return {
    ...(known.finished === undefined ? {} : { finished: known.finished }),
    ...(known.failures === undefined ? {} : { failures: known.failures }),
    urgent: known.urgent ?? DEFAULT_TIERS.urgent,
    active: known.active ?? DEFAULT_TIERS.active,
    digest: known.digest ?? DEFAULT_TIERS.digest,
    passive: known.passive ?? DEFAULT_TIERS.passive,
  }
}

export const notificationSettings = {
  get: async (): Promise<NotificationSettings> =>
    tiersOf((await sql<{ tiers: unknown }[]>`SELECT tiers FROM notification_settings WHERE id = 1`).at(0)?.tiers),
  /** Saves the tiers, and the old per-kind switches they imply for an earlier release. */
  set: async (tiers: NotificationSettings, db: Db = sql): Promise<void> => {
    const finished = tiers.active !== 'off'
    const needsYou = tiers.urgent === 'push'
    await db`INSERT INTO notification_settings (id, finished, needs_you, ea_replies, tiers, updated_at)
      VALUES (1, ${finished}, ${needsYou}, true, ${db.json({ ...tiers })}, ${now()})
      ON CONFLICT (id) DO UPDATE SET finished = excluded.finished, needs_you = excluded.needs_you,
        tiers = excluded.tiers, updated_at = excluded.updated_at`
  },
}
