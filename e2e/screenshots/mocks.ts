import type { Page, Route } from '@playwright/test'
import type {
  AccountStatus,
  DoctorReport,
  EaHealth,
  PendingRequests,
  PermissionRequest,
  PrCheck,
  PullRequest,
  ResourceSummary,
  SandboxStatus,
} from '@seti/shared'
import { INFRA_COMMAND } from '../../server/src/demo/content/cast.js'
import { mockChannels } from './channel-mocks.js'
import { NOW } from './clock.js'
import { GUIDE_MERGE } from './merge.js'
import { AGENTS, at, PR_URL } from './seed.js'

const envelope = <T>(data: T) => ({ data, meta: {} })

const check = (name: string, detail: string, state: PrCheck['state'] = 'success'): PrCheck => ({
  name,
  state,
  detail,
  url: null,
})

/** The storefront PR: green CI, a ready preview, changes asked for in two open threads. */
const STOREFRONT_PR: PullRequest = {
  key: 'storefront-482',
  repo_slug: 'acme/storefront',
  number: 482,
  title: 'fix(checkout): retry card captures on gateway timeouts',
  url: PR_URL,
  draft: false,
  author: 'seti-agent',
  head_ref: 'fix/checkout-capture-retry',
  base_ref: 'main',
  head_oid: '9c1e4b7a2f',
  updated_at: at(4),
  review_decision: 'changes_requested',
  mergeable: 'mergeable',
  labels: ['checkout', 'bug'],
  ci: 'success',
  checks: [
    check('lint', 'success'),
    check('typecheck', 'success'),
    check('unit', 'success'),
    check('e2e (chromium)', 'success'),
    check('preview deploy', 'success'),
  ],
  unresolved_threads: 2,
  preview: { state: 'ready', url: 'https://pr-482.storefront.example', commit: '9c1e4b7', stale: false },
  preview_host: null,
  tasks: [{ id: AGENTS.checkout, title: 'Retry card captures on gateway timeouts', status: 'running' }],
  related: [],
}

const PERMISSION: PermissionRequest = {
  id: 'perm-infra-1',
  task_id: AGENTS.infra,
  tool_name: 'Bash',
  call_id: null,
  kind: 'tool',
  summary: INFRA_COMMAND,
  description: null,
  input: JSON.stringify({ command: INFRA_COMMAND, description: 'Apply the upgrade' }, null, 2),
  reason: 'No rule allows terraform apply',
  caution: null,
  suggestions: ['Bash(terraform apply:*)'],
  narrow: null,
  editable: false,
  prs: [],
  plain: null,
  state: 'pending',
  message: null,
  edited: [],
  created_at: at(1),
  decided_at: null,
  timeout_at: null,
  timed_out: false,
}

/** The tool calls the agents wait on: the infra agent's apply and the docs agent's merge. */
const HELD = [PERMISSION, GUIDE_MERGE]

const TITLES: Record<string, string> = {
  [AGENTS.infra]: 'Upgrade staging Postgres to 17',
  [AGENTS.guide]: 'Write the v2 migration guide',
}

const CALM: ResourceSummary = {
  sampled_at: at(0),
  memory_percent: 38,
  memory_total_bytes: 32 * 1024 ** 3,
  cpu_percent: 22,
  anomalies: 0,
  severity: 'ok',
  rules: [],
  headline: null,
}

const ACCOUNT: AccountStatus = {
  account: null,
  logins: {
    accounts: [
      {
        id: 'work',
        name: 'Work',
        email: null,
        organization: 'Acme',
        plan: 'max',
        created_at: at(60 * 24 * 40),
        updated_at: at(60 * 24),
      },
    ],
    active_id: 'work',
    unsaved: null,
  },
  health: { state: 'ok', message: 'Signed in' },
  usage: {
    source: 'usage_api',
    observed_at: at(1),
    windows: [
      { key: 'five_hour', label: '5h', utilization: 34, resets_at: at(-140) },
      { key: 'seven_day', label: 'Week', utilization: 51, resets_at: at(-60 * 24 * 3) },
    ],
  },
  usage_note: null,
  rate_limit_event: null,
  task_error: null,
  fetched_at: at(1),
}

const EA_READY: EaHealth = {
  ok: true,
  configured: true,
  missing: [],
  model: 'gpt-realtime',
  text_model: 'gpt-4.1',
  chat_missing: [],
  turn: true,
}

const HOUR = 3_600_000

/** A mild autumn afternoon in Berlin, partly cloudy around NOW and clearing by the evening. */
function weatherSample(hoursFromNow: number) {
  const local = (((14 + hoursFromNow) % 24) + 24) % 24
  const evening = hoursFromNow >= 4
  return {
    at: new Date(NOW + hoursFromNow * HOUR).toISOString(),
    condition: evening ? 'clear' : 'partly_cloudy',
    label: evening ? 'Clear' : 'Partly cloudy',
    temperature: 12.4 - Math.abs(hoursFromNow) * 0.3,
    cloud_cover: evening ? 10 : 45,
    precipitation: 0,
    wind_speed: 11,
    wind_direction: 240,
    visibility: 20_000,
    is_day: local >= 7 && local < 17,
  }
}

const WEATHER = {
  lat: 52.5,
  lon: 13.4,
  current: weatherSample(0),
  hours: Array.from({ length: 48 }, (_, n) => weatherSample(n - 24)),
}

/** Answers with the server's own data changed by `patch`; a call cut off by a closing page ends. */
async function patchData<T>(route: Route, patch: (data: T) => T): Promise<void> {
  const response = await route.fetch().catch(() => null)
  const text = (await response?.text().catch(() => '')) ?? ''
  if (response === null || !response.ok() || text === '') {
    await route.abort().catch(() => undefined)
    return
  }
  const body = JSON.parse(text) as { data: T }
  await route.fulfill({ response, json: { ...body, data: patch(body.data) } })
}

/** Answers the calls that would reach GitHub, the host or a live agent with fixed data. */
export async function mockLiveServices(page: Page): Promise<void> {
  await mockChannels(page)
  await page.route(/\/api\/mods\/weather\/forecast\?/, async (route) => route.fulfill({ json: envelope(WEATHER) }))
  await page.route(/\/api\/prs\/lookup$/, async (route) => {
    const asked = new Set((route.request().postDataJSON() as { urls: string[] }).urls)
    await route.fulfill({ json: envelope({ prs: [STOREFRONT_PR].filter((pr) => asked.has(pr.url)), pending: [] }) })
  })
  await page.route(/\/api\/tasks\/[^/]+\/permission-requests$/, async (route) => {
    const url = route.request().url()
    await route.fulfill({ json: envelope(HELD.filter((held) => url.includes(held.task_id))) })
  })
  await page.route(/\/api\/requests(\?.*)?$/, async (route) => {
    const asked = new URL(route.request().url()).searchParams.get('task_id')
    const permissions = HELD.filter((held) => asked === null || held.task_id === asked).map((held) => ({
      ...held,
      task_title: TITLES[held.task_id] ?? '',
      digest: `digest-${held.id}`,
    }))
    await patchData<PendingRequests>(route, (data) => ({ ...data, permissions }))
  })
  await page.route(/\/api\/sandbox$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback()
      return
    }
    const response = await route.fetch()
    const body = (await response.json()) as { data: SandboxStatus }
    const data = { ...body.data, token_mode: 'agent', claude_credential: 'token', mcp_servers: [] }
    await route.fulfill({ response, json: { ...body, data } })
  })
  await page.route(/\/api\/tasks\/[^/]+\/seen$/, async (route) => route.fulfill({ json: envelope(null) }))
  await page.route('**/api/system/doctor', async (route) =>
    patchData<DoctorReport>(route, (data) => ({ ...data, missing: [] })),
  )
  await page.route('**/api/resources/summary', async (route) => route.fulfill({ json: envelope(CALM) }))
  await page.route('**/api/account', async (route) => route.fulfill({ json: envelope(ACCOUNT) }))
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: EA_READY }))
}
