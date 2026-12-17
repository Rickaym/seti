import { z } from 'zod'
import { eaCallEndInput } from './ea-call.js'

/** Where the user acted: a phone-sized touch screen, anything else, or no person at all. */
export const ANALYTICS_SURFACES = ['desktop', 'phone', 'none'] as const
export type AnalyticsSurface = (typeof ANALYTICS_SURFACES)[number]

/** The header the client names its surface in on every write, so server events carry it. */
export const SURFACE_HEADER = 'x-seti-surface'

/** Who caused an event; the EA, agents and mods count apart from the user. */
export const ANALYTICS_ACTORS = ['user', 'ea', 'agent', 'mod', 'system'] as const
export type AnalyticsActor = (typeof ANALYTICS_ACTORS)[number]

/** Every request that waits on the user, by its kind, with none of its content. */
export const REQUEST_CLASSES = [
  'permission_tool',
  'permission_repeat',
  'permission_review',
  'permission_egress',
  'question_choice',
  'question_yes_no',
  'question_secret',
  'change_allow_host',
  'change_api_key',
  'change_mcp_server',
  'change_shared_tool',
  'change_command',
  'change_desk',
] as const
export type RequestClass = (typeof REQUEST_CLASSES)[number]

export const REQUEST_OUTCOMES = [
  'allowed',
  'denied',
  'answered',
  'dismissed',
  'timed_out',
  'expired',
  'cancelled',
] as const
export type RequestOutcome = (typeof REQUEST_OUTCOMES)[number]

const MAX_WAIT_MS = 30 * 24 * 60 * 60 * 1000
const MAX_CALL_S = 24 * 60 * 60

/**
 * The closed catalogue of events: each name with the only properties it may carry. Every property
 * is an enum, a boolean or a bounded integer; a free string is never one (ANL-2).
 */
export const ANALYTICS_EVENTS = {
  request_asked: z.strictObject({ kind: z.enum(REQUEST_CLASSES) }),
  request_settled: z.strictObject({
    kind: z.enum(REQUEST_CLASSES),
    outcome: z.enum(REQUEST_OUTCOMES),
    wait_ms: z.number().int().min(0).max(MAX_WAIT_MS),
  }),
  ea_call_ended: z.strictObject({
    ended: eaCallEndInput.shape.reason,
    auto: z.boolean(),
    background: z.boolean(),
    duration_s: z.number().int().min(0).max(MAX_CALL_S).nullable(),
  }),
  ea_message_typed: z.strictObject({}),
}

export type AnalyticsEventName = keyof typeof ANALYTICS_EVENTS
export type AnalyticsProps<N extends AnalyticsEventName> = z.input<(typeof ANALYTICS_EVENTS)[N]>

/** One recorded event as Seti keeps it: the catalogue's properties and the common ones. */
export interface AnalyticsRecord {
  event: AnalyticsEventName
  distinct_id: string
  timestamp: string
  properties: Record<string, string | number | boolean | null>
}

/** Settings, Analytics: the switch, whether the operator forbade it, and the newest events. */
export interface AnalyticsState {
  recording: boolean
  /** `SETI_ANALYTICS=off` keeps analytics off on this install, whatever the switch says. */
  forbidden: boolean
  /** Events kept on this install. */
  kept: number
  /** Events dropped since the server started: a full buffer, a failed write or a bad property. */
  dropped: number
  /** The newest events exactly as kept, newest first. */
  recent: AnalyticsRecord[]
}

export const analyticsInput = z.strictObject({ recording: z.boolean() })
export type AnalyticsInput = z.input<typeof analyticsInput>
