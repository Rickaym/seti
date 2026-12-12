import { z } from 'zod'
import type { ChangeKind } from './change-requests.js'
import type { ReachWhy } from './reach-words.js'

/** The groups of an agent's reach, in the order every surface shows them. */
export const REACH_GROUPS = ['network', 'keys', 'tools', 'files', 'seti', 'docker'] as const
export type ReachGroup = (typeof REACH_GROUPS)[number]

/** Whether the agent runs in Seti's sandbox, or outside it with this machine's own access. */
export type ReachIsolation = 'closed' | 'none'

/**
 * On; off; on but not working, such as a missing key or an expired sign-in; or this machine's own
 * access, for an agent outside the sandbox. Off is least privilege, never an error.
 */
export type ReachState = 'on' | 'off' | 'limited' | 'host'

/** Where the state comes from: every agent's default, its credential, its own choice, or Seti. */
export type ReachSource = 'default' | 'credential' | 'own' | 'fixed'

/** A settings page a lever opens. */
export type ReachPage = 'sandbox' | 'credentials' | 'mcp' | 'runtimes'

/** The one thing that changes an item; only the user pulls it. */
export type ReachLever =
  | { kind: 'switch'; key: string }
  | { kind: 'allow_host'; host: string; port: number }
  | { kind: 'sign_in'; server: string }
  | { kind: 'page'; page: ReachPage }
  | { kind: 'none' }

/** What the agent used of an item in the window; `writes` is null where Seti does not tell them. */
export interface ReachUse {
  requests: number
  writes: number | null
  last_day: string
}

/** One thing the agent can reach, or could with a lever; names and states, never a value. */
export interface ReachItem {
  /** Such as 'ssh:db-1', 'mcp:linear', 'connection:<id>', 'host:api.example.com:443', 'folder:/abs'. */
  key: string
  group: ReachGroup
  name: string
  detail: string | null
  state: ReachState
  source: ReachSource
  /** Why it is not plainly on; null when it is. */
  why: ReachWhy | null
  lever: ReachLever
  /** The request_change kind the agent asks for it with; null when it cannot ask. */
  agent_ask: ChangeKind | null
  /** The EA may change it on the user's yes. */
  ea_may: boolean
  used: ReachUse | null
}

/** What one agent can reach, in groups, and why each item that is not on is not. */
export interface AgentReach {
  task_id: string
  isolation: ReachIsolation
  /** The window `used` counts, in days up to today. */
  days: number
  items: ReachItem[]
}

const REACH_DAYS_MAX = 30

export const reachQuery = z.object({ days: z.coerce.number().int().min(1).max(REACH_DAYS_MAX).default(7) })
