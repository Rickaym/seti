import {
  ANALYTICS_SETTINGS_PAGES,
  BROWSER_BATCH_MAX,
  BROWSER_EVENT_MAX_AGE_MS,
  type AnalyticsProps,
  type AnalyticsScreen,
  type AnalyticsSettingsPage,
  type BrowserEventName,
  type BrowserEventsResult,
  type ClientErrorClass,
} from '@seti/shared'
import { useEffect } from 'react'
import { API_FAILURE, apiBeacon, apiPost, RequestError } from '@/api'
import { demoResetsAt } from '@/lib/demo'
import type { Route } from '@/lib/route'

const FLUSH_MS = 15_000
const QUEUE_MAX = 200
/** Coming back after this long in the background counts as opening Seti again. */
const RESUME_AFTER_MS = 30 * 60_000
/** At most one report of each kind of failure a minute, so a broken view never floods the record. */
const ERROR_GAP_MS = 60_000
const REPORT_PATH = '/analytics/events'
const RECORDING_URL = '/api/analytics/recording'

interface Pending {
  event: BrowserEventName
  props: Record<string, unknown>
  at: number
}

interface Place {
  screen: AnalyticsScreen
  settings_page: AnalyticsSettingsPage | null
}

let recording = false
let queue: Pending[] = []
let timer: number | null = null
let hiddenAt: number | null = null
let place: Place = { screen: 'home', settings_page: null }
const lastError = new Map<ClientErrorClass, number>()

/** Seti's own sections that are a screen of their own; agents and settings say more. */
const SCREENS: Partial<Record<string, AnalyticsScreen>> = {
  ea: 'ea',
  home: 'home',
  requests: 'requests',
  desks: 'desks',
  context: 'context',
}

const isCorePage = (key: string): key is AnalyticsSettingsPage =>
  (ANALYTICS_SETTINGS_PAGES as readonly string[]).includes(key)

/** Where a route is, by section and settings page alone; ids and details never leave it. */
export function placeOf(route: Pick<Route, 'section' | 'id' | 'detail'>): Place {
  if (route.section === 'settings') {
    const page = route.id ?? 'general'
    return { screen: 'settings', settings_page: isCorePage(page) ? page : 'mod' }
  }
  if (route.section === 'agents') {
    return { screen: route.id === null ? 'agents' : 'agent', settings_page: null }
  }
  return { screen: SCREENS[route.section] ?? 'mod', settings_page: null }
}

function client(): AnalyticsProps<'app_opened'>['client'] {
  if (document.referrer.startsWith('android-app://')) {
    return 'android_app'
  }
  return window.matchMedia('(display-mode: standalone)').matches ? 'pwa' : 'browser'
}

const report = () => {
  const now = Date.now()
  const events = queue.splice(0, BROWSER_BATCH_MAX)
  const ago = (at: number) => Math.min(BROWSER_EVENT_MAX_AGE_MS, Math.max(0, now - at))
  return {
    events,
    body: { events: events.map((one) => ({ event: one.event, props: one.props, ms_ago: ago(one.at) })) },
  }
}

async function flush(): Promise<void> {
  timer = null
  if (!recording || queue.length === 0) {
    return
  }
  const { events, body } = report()
  try {
    recording = (await apiPost<BrowserEventsResult>(REPORT_PATH, body)).recording
  } catch (e) {
    const refused = e instanceof RequestError && e.status < 500
    queue = refused ? [] : [...events, ...queue].slice(-QUEUE_MAX)
  }
  if (!recording) {
    queue = []
  }
  schedule()
}

function schedule(): void {
  if (timer === null && queue.length > 0) {
    timer = window.setTimeout(() => void flush(), FLUSH_MS)
  }
}

/** Queues one event while the user records usage; nothing is kept or sent while it is off. */
export function reportUsage<N extends BrowserEventName>(event: N, props: AnalyticsProps<N>): void {
  if (!recording) {
    return
  }
  queue.push({ event, props, at: Date.now() })
  if (queue.length > QUEUE_MAX) {
    queue.shift()
  }
  schedule()
}

/** Reports a failure by its class alone, at most once a minute for each class. */
export function reportClientError(kind: ClientErrorClass): void {
  const now = Date.now()
  if (now - (lastError.get(kind) ?? 0) >= ERROR_GAP_MS) {
    lastError.set(kind, now)
    reportUsage('client_error', { class: kind, screen: place.screen })
  }
}

/** Follows the Record usage switch as the user changes it on Settings, Analytics. */
export function setUsageRecording(on: boolean): void {
  recording = on
  if (!on) {
    queue = []
  }
}

function onVisibility(): void {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now()
    if (recording && queue.length > 0) {
      apiBeacon(REPORT_PATH, report().body, 'POST')
    }
    return
  }
  if (hiddenAt !== null && Date.now() - hiddenAt >= RESUME_AFTER_MS) {
    reportUsage('app_opened', { client: client(), resumed: true })
  }
  hiddenAt = null
}

const onApiFailure = (event: Event) => {
  const kind: unknown = event instanceof CustomEvent ? event.detail : null
  if (kind === 'api_5xx' || kind === 'network') {
    reportClientError(kind)
  }
}

const onPreloadError = () => {
  reportClientError('chunk_load')
}

/**
 * Whether the user records usage, asked quietly: a refusal, a lost connection or a signed-out
 * browser reads as off and is never reported. The demo holds analytics off, so it never asks.
 */
async function recordingNow(): Promise<boolean> {
  if (demoResetsAt() !== null) {
    return false
  }
  try {
    const res = await fetch(RECORDING_URL)
    return res.ok && ((await res.json()) as { data?: { recording?: unknown } }).data?.recording === true
  } catch {
    return false
  }
}

async function start(): Promise<void> {
  recording = await recordingNow()
  reportUsage('app_opened', { client: client(), resumed: false })
  reportUsage('screen_viewed', place)
}

/** Reports the app's opening and each screen the user moves to, while Record usage is on. */
export function useUsageEvents(route: Route): void {
  const { screen, settings_page } = placeOf(route)
  useEffect(() => {
    void start()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener(API_FAILURE, onApiFailure)
    window.addEventListener('vite:preloadError', onPreloadError)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener(API_FAILURE, onApiFailure)
      window.removeEventListener('vite:preloadError', onPreloadError)
    }
  }, [])
  useEffect(() => {
    if (screen !== place.screen || settings_page !== place.settings_page) {
      place = { screen, settings_page }
      reportUsage('screen_viewed', place)
    }
  }, [screen, settings_page])
}
