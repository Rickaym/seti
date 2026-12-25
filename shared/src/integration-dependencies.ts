import type { IntegrationStatus } from './mcp.js'

/** Configured access before per-runtime, plugin, context-window or sandbox exclusions. */
export interface IntegrationServerDependencies {
  name: string
  default_enabled: boolean
  default_override: boolean | null
  agents: number
  /** Explicit choices include denials, which must also survive a migration. */
  agent_overrides: number
  archived_overrides: number
  credentials: number
  /** Stored pins may be stale. Neither flag is proof of a working identity. */
  host_grant: boolean
  marked: boolean
  permissions: number
  pending: number
  blockers: string[]
}

/** Follows and inbound delivery belong to the service, independently of server names. */
export interface IntegrationDependencies {
  provider: IntegrationStatus['provider']
  active_follows: number
  archived_follows: number
  blockers: string[]
  servers: IntegrationServerDependencies[]
}
