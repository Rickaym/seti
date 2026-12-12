import type {
  BackupHealth,
  BackupLevel,
  CapabilitiesSummary,
  ChannelsSummary,
  DiskLevel,
  LaunchCanary,
  PushHealth,
  ResourceSummary,
} from '@seti/shared'
import { createContext } from 'react'
import type { Connection } from '@/components/status-bar/connection'

/**
 * Warning colours the item on the bar; only critical fills it, so it outranks a failed agent. In
 * Calm colour is spent once: a failure takes the failure colour and everything else is muted.
 */
export type StatusTone = 'default' | 'muted' | 'warning' | 'critical' | 'danger'

export const TONE: Record<StatusTone, string> = {
  default: 'text-foreground/80 calm:text-muted-foreground',
  muted: 'text-muted-foreground',
  warning: 'text-warning-text calm:text-muted-foreground',
  critical: 'bg-warning-fill text-warning-foreground calm:bg-transparent calm:text-destructive',
  danger: 'text-destructive',
}

/** Whether a tone is a real failure, the one state Calm marks in the failure colour. */
export const failedTone = (tone: StatusTone): boolean => tone === 'danger' || tone === 'critical'

const RANK: Record<StatusTone, number> = { muted: 0, default: 1, warning: 2, danger: 3, critical: 4 }

/** The tone that outranks the others, for an item that stands for several. */
export const worstTone = (tones: readonly StatusTone[]): StatusTone =>
  tones.reduce<StatusTone>((worst, tone) => (RANK[tone] > RANK[worst] ? tone : worst), 'default')

export function resourcesTone(summary: ResourceSummary): StatusTone {
  if (summary.anomalies === 0) {
    return 'default'
  }
  return summary.severity === 'critical' ? 'critical' : 'warning'
}

/** A failing poller or reminder is red, a stale or erroring one amber. */
export function channelsTone(summary: ChannelsSummary): StatusTone {
  if (summary.attention.some((entry) => entry.problem === 'failing')) {
    return 'danger'
  }
  return summary.attention.length > 0 ? 'warning' : 'default'
}

export const mcpTone = (summary: CapabilitiesSummary): StatusTone =>
  summary.servers['needs-auth'] + summary.servers.failed > 0 ? 'warning' : 'default'

const DISK_TONES: Record<DiskLevel, StatusTone> = { ok: 'default', warning: 'warning', failure: 'danger' }

/** A disk filling within days is amber; one nearly full is red, as Seti then pauses its own jobs. */
export const diskTone = (level: DiskLevel): StatusTone => DISK_TONES[level]

/** Push that has reached no device for a day is amber: the user may be missing what needs them. */
export const pushTone = (health: PushHealth): StatusTone => (health.level === 'failing' ? 'warning' : 'default')

/** A failed launch canary is red, since agents cannot start; the sandbox off is amber. */
export function sandboxTone(enabled: boolean, canary: LaunchCanary | null = null): StatusTone {
  if (canary?.state === 'failed') {
    return 'danger'
  }
  return enabled ? 'default' : 'warning'
}

const BACKUP_TONES: Record<BackupLevel, StatusTone> = {
  off: 'muted',
  waiting: 'default',
  ok: 'default',
  warning: 'warning',
}

/** Backups that are off stay quiet; only a failed, old or same-disk backup asks for a look. */
export const backupTone = (health: BackupHealth): StatusTone => BACKUP_TONES[health.level]

/** A lost link is the network's state, not a fault of the server, so it stays quiet. */
export function apiTone(connection: Connection): StatusTone {
  if (connection === 'offline' || connection === 'reconnecting') {
    return 'muted'
  }
  return connection === 'down' ? 'danger' : 'default'
}

/** Inside the phone's health sheet: items render as rows with their hint; a press closes it. */
export const RowContext = createContext<{ onPick: () => void } | null>(null)
