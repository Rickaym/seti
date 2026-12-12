import type { Page } from '@playwright/test'
import { CLAUDE_TOKEN_ACCOUNT, type AccountLimit, type AccountLimits, type AccountStatus } from '@seti/shared'

const MINUTE = 60_000
const at = (ms: number) => new Date(Date.now() + ms).toISOString()

const windows = (fiveHour: number, weekly: number) => [
  { key: 'five_hour', label: '5-hour', utilization: fiveHour, resets_at: at(90 * MINUTE) },
  { key: 'seven_day', label: 'Weekly', utilization: weekly, resets_at: at(3 * 24 * 60 * MINUTE) },
]

const base = {
  in_use: false,
  login_id: null,
  source: null,
  read_at: null,
  note: null,
  agents: [],
  agent_count: 0,
} satisfies Partial<AccountLimit>

/** As the server sorts them: one near its weekly limit, the login in use, the token, a key. */
const LIMITS: AccountLimits = {
  accounts: [
    {
      ...base,
      key: 'claude:home',
      runtime: 'claude',
      label: 'Home',
      login_id: 'login-home',
      detail: 'Pro, ho...@example.com',
      windows: windows(30, 92),
      source: 'kept',
      read_at: at(-2 * 60 * MINUTE),
      note: 'Read while Claude Code used this login; switch to it to read it again.',
    },
    {
      ...base,
      key: 'claude:work',
      runtime: 'claude',
      label: 'Work',
      detail: 'Max, wo...@example.com',
      in_use: true,
      login_id: 'login-work',
      windows: windows(40, 20),
      source: 'usage_api',
      read_at: at(-3 * MINUTE),
      agents: [
        { id: 'a1', title: 'Fix the build' },
        { id: 'a2', title: 'Write the docs' },
      ],
      agent_count: 2,
    },
    {
      ...base,
      key: CLAUDE_TOKEN_ACCOUNT,
      runtime: 'claude',
      label: 'Claude token',
      detail: 'Long-lived token for sandboxed agents',
      windows: windows(10, 5),
      source: 'task_stream',
      read_at: at(-10 * MINUTE),
    },
    {
      ...base,
      key: 'codex:key',
      runtime: 'codex',
      label: 'openai',
      detail: 'OpenAI API key',
      windows: [],
      note: 'OpenAI reports no plan limits for an API key: the rate limit notice Codex gets for one is empty.',
      agents: [{ id: 'a3', title: 'Port the parser' }],
      agent_count: 1,
    },
    {
      ...base,
      key: 'claude:spare',
      runtime: 'claude',
      label: 'Spare',
      login_id: 'login-spare',
      detail: 'Pro, sp...@example.com',
      windows: [],
      note: "Seti reads a login's limits while Claude Code on this machine uses it, and has not read this one yet.",
    },
  ],
  checked_at: at(-3 * MINUTE),
  retry_at: null,
}

const login = (id: string, name: string, plan: string) => ({
  id,
  name,
  email: `${name.toLowerCase()}@example.com`,
  organization: null,
  plan,
  created_at: at(-7 * 24 * 60 * MINUTE),
  updated_at: at(-7 * 24 * 60 * MINUTE),
})

/** The login in use as /account reports it, with the same windows as its entry above. */
const WORK_STATUS: AccountStatus = {
  account: {
    email: 'work@example.com',
    organization: 'Work',
    subscription_type: 'max',
    token_source: null,
    api_key_source: null,
    api_provider: null,
  },
  logins: {
    accounts: [
      login('login-home', 'Home', 'pro'),
      login('login-work', 'Work', 'max'),
      login('login-spare', 'Spare', 'pro'),
    ],
    active_id: 'login-work',
    unsaved: null,
  },
  health: { state: 'ok', message: 'Using the Claude Code login of work@example.com.' },
  usage: { source: 'usage_api', observed_at: at(-3 * MINUTE), windows: windows(40, 20) },
  usage_note: null,
  rate_limit_event: {
    task_id: 'a1',
    task_title: 'Fix the build',
    at: at(-5 * MINUTE),
    status: 'allowed',
    rate_limit_type: 'five_hour',
    windows: [],
  },
  task_error: null,
  fetched_at: at(-3 * MINUTE),
}

/** Serves the fixtures in place of the server's own readings; counts the Refresh posts. */
export async function serveLimits(page: Page): Promise<{ refreshes: () => number }> {
  let refreshes = 0
  await page.route('**/api/account/limits/refresh', async (route) => {
    refreshes += 1
    await route.fulfill({ json: { data: LIMITS, meta: {} } })
  })
  await page.route('**/api/account/limits', async (route) => route.fulfill({ json: { data: LIMITS, meta: {} } }))
  await page.route('**/api/account', async (route) => route.fulfill({ json: { data: WORK_STATUS, meta: {} } }))
  return { refreshes: () => refreshes }
}
