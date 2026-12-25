import { z } from 'zod'
import { UI_EVENTS } from './analytics-ui.js'
import { WORK_EVENTS } from './analytics-work.js'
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

/** How the user opened Seti: a browser tab, the installed web app, or the Android app. */
export const ANALYTICS_CLIENTS = ['browser', 'pwa', 'android_app'] as const

/** Where the user is, by section, never by a URL or an id; `mod` is any mod's section. */
export const ANALYTICS_SCREENS = [
  'ea',
  'home',
  'agents',
  'agent',
  'requests',
  'desks',
  'context',
  'settings',
  'mod',
] as const
export type AnalyticsScreen = (typeof ANALYTICS_SCREENS)[number]

/** Seti's own settings pages; a mod's page is `mod`, and a page this list lacks is `other`. */
export const ANALYTICS_SETTINGS_PAGES = [
  'general',
  'notifications',
  'ea',
  'about',
  'json',
  'agents',
  'resources',
  'usage',
  'runtimes',
  'storage',
  'channels',
  'mcp',
  'integrations',
  'plugins',
  'skills',
  'tools',
  'signin',
  'sandbox',
  'permissions',
  'connections',
  'credentials',
  'ssh',
  'network-hosts',
  'sharing',
  'analytics',
  'audit',
  'mods',
  'mod',
  'other',
] as const
export type AnalyticsSettingsPage = (typeof ANALYTICS_SETTINGS_PAGES)[number]

/** What failed in the client, by class alone; never its message, stack or URL. */
export const CLIENT_ERROR_CLASSES = ['render', 'chunk_load', 'api_5xx', 'network'] as const
export type ClientErrorClass = (typeof CLIENT_ERROR_CLASSES)[number]

const MAX_WAIT_MS = 30 * 24 * 60 * 60 * 1000
const MAX_CALL_S = 24 * 60 * 60

/**
 * The closed catalogue of events: each name with the only properties it may carry. Every property
 * is an enum, a boolean or a bounded integer; a free string is never one (ANL-2).
 */
export const ANALYTICS_EVENTS = {
  request_asked: z.strictObject({ kind: z.enum(REQUEST_CLASSES), repeat: z.boolean().default(false) }),
  request_settled: z.strictObject({
    kind: z.enum(REQUEST_CLASSES),
    outcome: z.enum(REQUEST_OUTCOMES),
    wait_ms: z.number().int().min(0).max(MAX_WAIT_MS),
    agent_running: z.boolean().nullable().default(null),
    ended_turn_soon: z.boolean().nullable().default(null),
  }),
  ea_call_ended: z.strictObject({
    ended: eaCallEndInput.shape.reason,
    auto: z.boolean(),
    background: z.boolean(),
    duration_s: z.number().int().min(0).max(MAX_CALL_S).nullable(),
  }),
  ea_message_typed: z.strictObject({}),
  app_opened: z.strictObject({ client: z.enum(ANALYTICS_CLIENTS), resumed: z.boolean() }),
  screen_viewed: z.strictObject({
    screen: z.enum(ANALYTICS_SCREENS),
    settings_page: z.enum(ANALYTICS_SETTINGS_PAGES).nullable(),
  }),
  client_error: z.strictObject({ class: z.enum(CLIENT_ERROR_CLASSES), screen: z.enum(ANALYTICS_SCREENS) }),
  ...WORK_EVENTS,
  ...UI_EVENTS,
}

export type AnalyticsEventName = keyof typeof ANALYTICS_EVENTS

export { isLocalOnly } from './analytics-work.js'
export { attachmentCount, queryBand, resultBand, textBand } from './analytics-ui.js'
export type AnalyticsProps<N extends AnalyticsEventName> = z.input<(typeof ANALYTICS_EVENTS)[N]>

/** The only events a client may report; every other event is the server's own (ANL-10). */
export const BROWSER_EVENTS = [
  'app_opened',
  'screen_viewed',
  'client_error',
  'palette_used',
  'search_used',
  'file_opened',
  'composer_sent',
] as const satisfies readonly AnalyticsEventName[]
export type BrowserEventName = (typeof BROWSER_EVENTS)[number]

/** Events one report from a client may carry, and how old one may be when it arrives. */
export const BROWSER_BATCH_MAX = 50
export const BROWSER_EVENT_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const BROWSER_BATCH_BYTES = 32 * 1024

/** A client's report: each event's name, its properties and how long ago it happened. */
export const browserEventsInput = z.strictObject({
  events: z
    .array(
      z.strictObject({
        event: z.string().max(40),
        props: z.record(z.string(), z.unknown()),
        ms_ago: z.number().int().min(0).max(BROWSER_EVENT_MAX_AGE_MS),
      }),
    )
    .max(BROWSER_BATCH_MAX),
})
export type BrowserEventsInput = z.input<typeof browserEventsInput>

/** What a report recorded and dropped, and whether recording is on for the client's next one. */
export interface BrowserEventsResult {
  recording: boolean
  recorded: number
  dropped: number
}

/** One recorded event as Seti keeps it: the catalogue's properties and the common ones. */
export interface AnalyticsRecord {
  event: AnalyticsEventName
  distinct_id: string
  timestamp: string
  /** Sign-in and security events: kept on this install and never sent anywhere (ANL-12). */
  local_only: boolean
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
