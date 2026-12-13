import type { BackupHealth } from './backup.js'
import type { LaunchCanary } from './canary.js'
import type { DiskHealth } from './disk.js'
import type { MemoryFloor } from './memory-floor.js'
import type { PushHealth } from './notifications.js'
import type { GitHubTokenMode } from './sandbox.js'

export interface SystemInfo {
  permission_mode: string
  /** Whether task sessions run sandboxed by default, and the GitHub token they get. */
  sandbox: {
    enabled: boolean
    token_mode: GitHubTokenMode
    /** Why this install cannot offer Host network, such as a kernel without Landlock network rules. */
    host_network?: string | null
  }
  /** The UI build the server hands out now, as index.html names it; null when none is built. */
  build: string | null
  /** Free space on the disks Seti depends on, for the status bar's health. */
  disk: DiskHealth
  /** Available memory against the floor new turns wait under, for the status bar's health. */
  memory: MemoryFloor
  /** Whether push notifications reach any device, for the status bar's health. */
  push: PushHealth
  /** The last good backup, its age and what to check, for the status bar's health. */
  backup: BackupHealth
  /** The latest launch canary, which proves agents' sandboxes start; null until one ran. */
  canary: LaunchCanary | null
}

export interface Envelope<T> {
  data: T
  meta: Record<string, unknown>
}

export interface ApiError {
  error: { title: string; detail: string }
}
