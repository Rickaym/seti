import { z } from 'zod'
import { STORED_RUNTIMES } from './runtimes/stored.js'

/** What the user, the EA, an agent or Seti did to an agent, by the kind of change alone. */
const AGENT_ACTIONS = [
  'stop',
  'restart',
  'archive',
  'unarchive',
  'delete',
  'rewind',
  'rename',
  'pin',
  'recolor',
  'move',
  'runtime_change',
  'access_change',
  'role_change',
  'bypass_on',
  'side_chat',
  'unqueue',
  'process_stop',
  'attach',
] as const

const TERMINAL_KINDS = ['agent', 'host'] as const
const OPEN_CLOSE = ['opened', 'closed'] as const
const FILE_ACTIONS = ['saved', 'shared', 'pinned'] as const
const PR_ACTIONS = ['linked', 'unlinked'] as const
const DREAM_ACTIONS = [
  'started',
  'ended',
  'night_ended',
  'night_missed',
  'reverted',
  'tidy_undone',
  'restored',
] as const
const STORAGE_ACTIONS = [
  'agent_cleaned',
  'orphans_removed',
  'docker_pruned',
  'swept',
  'backup_created',
  'backup_failed',
] as const
const MOD_ACTIONS = [
  'enabled',
  'disabled',
  'installed',
  'updated',
  'uninstalled',
  'rolled_back',
  'paused',
  'settings_changed',
  'action_run',
] as const
const AUTH_ACTIONS = [
  'signin',
  'signin_failed',
  'signout',
  'stepped_up',
  'local_signin',
  'passkey_added',
  'passkey_removed',
  'device_paired',
  'device_revoked',
] as const
/** Settings by area, never by value: which part of Seti the user configured. */
const SETTING_AREAS = [
  'sandbox',
  'theme',
  'name',
  'access_default',
  'notifications',
  'permission_rules',
  'permission_timeout',
  'auto_archive',
  'compaction',
  'memory_cap',
  'cpu_cap',
  'storage_schedule',
  'away',
  'connections',
  'secrets',
  'ssh',
  'network_hosts',
  'channels',
  'sharing',
  'runtimes',
  'dreaming',
  'sign_in',
  'analytics',
] as const

/** Settings areas about who and what may reach Seti or the outside; they stay on this install. */
const SECURITY_AREAS: ReadonlySet<string> = new Set([
  'sandbox',
  'access_default',
  'permission_rules',
  'permission_timeout',
  'connections',
  'secrets',
  'ssh',
  'network_hosts',
  'sharing',
  'sign_in',
  'analytics',
])
const SYSTEM_ACTIONS = [
  'started',
  'stopping',
  'upgrade_started',
  'upgrade_ended',
  'disk_floor_crossed',
  'memory_floor_crossed',
] as const

/** Verdicts of Seti's judge on calls no rule decides, and how each came. */
const JUDGE_VERDICTS = ['allow', 'ask', 'deny'] as const
const JUDGE_OUTCOMES = ['answered', 'cached', 'timeout', 'error', 'unreadable'] as const

const TURN_STATUSES = ['ok', 'error', 'interrupted'] as const
const TURN_CAUSES = ['input', 'background'] as const
/** Methods a write uses; reads are never counted. */
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const
const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx'] as const

/**
 * A route as Seti's own router declares it, with parameters in place of every id, such as
 * `/api/tasks/:id/messages`; only the server sets it, from the route that answered.
 */
const ROUTE_TEMPLATE = /^\/api(?:\/(?::[A-Za-z_]+|[a-z0-9][a-z0-9._-]*))+$/

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

const action = <T extends readonly [string, ...string[]]>(values: T) => z.strictObject({ action: z.enum(values) })

/** Events of agents' work and Seti's own life, each with only the properties it may carry. */
export const WORK_EVENTS = {
  agent_started: z.strictObject({ runtime: z.enum(STORED_RUNTIMES), sandboxed: z.boolean(), delegated: z.boolean() }),
  turn_finished: z.strictObject({
    runtime: z.enum(STORED_RUNTIMES),
    status: z.enum(TURN_STATUSES),
    cause: z.enum(TURN_CAUSES),
    steps: z.number().int().min(0).max(100_000),
    duration_ms: z.number().int().min(0).max(DAY_MS),
    cost_cents: z.number().int().min(0).max(10_000_000),
  }),
  message_sent: z.strictObject({}),
  judge_answered: z.strictObject({
    verdict: z.enum(JUDGE_VERDICTS),
    outcome: z.enum(JUDGE_OUTCOMES),
    duration_ms: z.number().int().min(0).max(MINUTE_MS),
  }),
  agent_action: action(AGENT_ACTIONS),
  terminal_event: z.strictObject({ kind: z.enum(TERMINAL_KINDS), action: z.enum(OPEN_CLOSE) }),
  file_event: action(FILE_ACTIONS),
  pr_event: action(PR_ACTIONS),
  dream_event: action(DREAM_ACTIONS),
  storage_event: action(STORAGE_ACTIONS),
  mod_event: action(MOD_ACTIONS),
  auth_event: action(AUTH_ACTIONS),
  setting_changed: z.strictObject({ area: z.enum(SETTING_AREAS) }),
  system_event: action(SYSTEM_ACTIONS),
  api_write: z.strictObject({
    route: z.string().max(120).regex(ROUTE_TEMPLATE),
    method: z.enum(WRITE_METHODS),
    status: z.enum(STATUS_CLASSES),
    duration_ms: z
      .number()
      .int()
      .min(0)
      .max(10 * MINUTE_MS),
  }),
}

/**
 * Whether an event stays on this install whatever sink is on (ANL-12): every sign-in event and
 * every change to a security setting. A write to a security route is marked by the server, which
 * knows its routes; nothing here reads a value.
 */
export function isLocalOnly(event: string, props: unknown): boolean {
  if (event === 'auth_event') {
    return true
  }
  const area = typeof props === 'object' && props !== null && 'area' in props ? props.area : null
  return event === 'setting_changed' && typeof area === 'string' && SECURITY_AREAS.has(area)
}
