import type { Locator, Page } from '@playwright/test'
import {
  BACKUP_OFF,
  NO_DISK_HEALTH,
  NO_LOGINS,
  NO_MEMORY_FLOOR,
  PUSH_OK,
  type AccountStatus,
  type SystemInfo,
} from '@seti/shared'
import { expect, test } from './support/fixtures.js'
import {
  eaRow,
  healthButton,
  healthGroup,
  healthSheet,
  reachStatusItem,
  statusBar,
  statusItemHint,
} from './support/frame.js'

const MINUTE = 60_000

const bar = (page: Page) => statusBar(page)
const hint = (page: Page) => page.getByRole('tooltip')

/** Opens the Status list behind the health mark, where every health item is a row. */
async function openStatusList(page: Page) {
  if (!(await healthSheet(page).isVisible())) {
    await healthButton(page).click()
  }
  await expect(healthSheet(page)).toBeVisible()
  return healthSheet(page)
}

/** Radix keeps a hint open until the pointer moves again outside it, so leave in a few steps. */
async function leave(page: Page): Promise<void> {
  await page.mouse.move(720, 10, { steps: 5 })
  await expect(hint(page)).toHaveCount(0)
}

const at = (ms: number) => new Date(Date.now() + ms).toISOString()

async function serve(page: Page, path: string, data: unknown): Promise<void> {
  await page.route(`**/api${path}`, async (route) => route.fulfill({ json: { data, meta: {} } }))
}

function account(windows: [key: string, label: string, used: number][]): AccountStatus {
  return {
    account: {
      email: 'e2e@seti.invalid',
      organization: 'Seti E2E',
      subscription_type: 'max',
      token_source: null,
      api_key_source: null,
      api_provider: null,
    },
    logins: NO_LOGINS,
    health: { state: 'ok', message: 'Using the Claude Code login of e2e@seti.invalid.' },
    usage: {
      source: 'usage_api',
      observed_at: at(0),
      windows: windows.map(([key, label, used]) => ({ key, label, utilization: used, resets_at: at(90 * MINUTE) })),
    },
    usage_note: null,
    rate_limit_event: null,
    task_error: null,
    fetched_at: at(0),
  }
}

test('sandbox off is a warning icon and auto permission mode is a plain one, each says its state on hover', async ({
  page,
}) => {
  const system: SystemInfo = {
    permission_mode: 'auto',
    sandbox: { enabled: false, token_mode: 'none' },
    build: null,
    disk: NO_DISK_HEALTH,
    memory: NO_MEMORY_FLOOR,
    push: PUSH_OK,
    backup: BACKUP_OFF,
    canary: null,
  }
  await serve(page, '/system', system)
  await page.goto('/#agents')

  const sandbox = await reachStatusItem(page, 'Sandbox off')
  await expect(sandbox).toHaveAttribute('data-tone', 'warning')
  await expect(sandbox).not.toHaveClass(/bg-warning-fill/)
  const said = await statusItemHint(page, sandbox)
  if (said !== sandbox) {
    await expect(sandbox, 'the line shows the icon and its word').toHaveText('Sandbox')
  }
  await expect(said).toContainText('Sandbox off')
  await expect(said).toContainText('Agent commands run with full access to this machine and the network.')

  if (said !== sandbox) {
    await leave(page)
  }
  const list = await openStatusList(page)
  const permission = list.getByRole('status', { name: 'Permission mode auto' })
  await expect(permission).toHaveAttribute('data-tone', 'default')
  await expect(permission).toContainText('Permission mode: auto')
  await expect(permission).toContainText('A classifier allows or turns down other calls')
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()

  await (await reachStatusItem(page, 'Sandbox off')).click()
  await expect(page).toHaveURL(/#settings\/sandbox$/)
})

const DAY = 24 * 60 * MINUTE

test('account usage dims the weekly fill behind the 5-hour one, past it when the week is fuller', async ({ page }) => {
  const status = account([
    ['five_hour', '5-hour', 24],
    ['seven_day', 'Weekly', 61],
  ])
  const weeklyReset = at(3 * DAY)
  await serve(page, '/account', {
    ...status,
    usage: status.usage && {
      ...status.usage,
      windows: status.usage.windows.map((w) => (w.key === 'seven_day' ? { ...w, resets_at: weeklyReset } : w)),
    },
  })
  await page.goto('/#agents')
  const item = await reachStatusItem(page, /^Claude account: 5-hour 24%, weekly 61%, 5-hour resets \d\d:\d\d [AP]M$/)
  const bars = item.getByTestId('usage-bar')
  await expect(bars).toHaveCount(1)
  await expect(bars).toHaveAttribute('data-window', 'five_hour')
  await expect(bars).toHaveAttribute('data-percent', '24')
  await expect(bars.getByTestId('usage-primary')).toHaveAttribute('style', /width: 24%/)
  const weekly = bars.getByTestId('usage-weekly')
  await expect(weekly).toHaveAttribute('style', /width: 61%/)
  await expect(weekly).toHaveAttribute('data-level', 'normal')
  await expect(weekly).toHaveCSS('opacity', '0.4')
  await expect(bars.getByTestId('usage-weekly-marker')).toHaveAttribute('data-position', 'above')

  const said = await statusItemHint(page, item)
  if (said !== item) {
    await expect(item, 'the line shows the meter alone').toHaveText('')
  }
  await expect(said).toContainText('Plan usage')
  await expect(said).toContainText(/5-hour: 24%, resets in 1h (29|30)m \(\d\d:\d\d [AP]M\)\./)
  await expect(said).toContainText(/Weekly: 61%, resets in (3d 0h|2d 23h) \(\w{3} \d\d:\d\d [AP]M\)\./)
  await expect(said).toContainText(/Checked \d\d:\d\d [AP]M\. Click for details\.$/)

  await item.click()
  await expect(page).toHaveURL(/#settings\/runtimes$/)
  const details = page.getByRole('main')
  await expect(details.getByRole('meter', { name: '5-hour usage' })).toHaveAttribute('aria-valuenow', '24')
  await expect(details.getByRole('meter', { name: 'Weekly usage' })).toHaveAttribute('aria-valuenow', '61')
  const weekday = new Date(weeklyReset).toLocaleString('en-US', { weekday: 'short', timeZone: 'Europe/Berlin' })
  await expect(details).toContainText(new RegExp(`resets in .+ \\(${weekday} \\d\\d:\\d\\d [AP]M\\)`))
  await expect(details).toContainText('e2e@seti.invalid')
  await expect(details).toContainText('Seti E2E')
})

test('account usage marks a weekly level under the 5-hour fill and keeps a hot model window apart', async ({
  page,
}) => {
  await serve(
    page,
    '/account',
    account([
      ['five_hour', '5-hour', 85],
      ['seven_day', 'Weekly', 30],
      ['seven_day_opus', 'Weekly Opus', 96],
      ['model:Fable', 'Weekly Fable', 12],
    ]),
  )
  await page.goto('/#agents')
  const item = await reachStatusItem(page, 'Claude account: 5-hour 85%, weekly 30%, weekly Opus 96%')
  const bars = item.getByTestId('usage-bar')
  await expect(bars).toHaveCount(2)
  await expect(bars.first()).toHaveAttribute('data-level', 'warning')
  await expect(bars.first().getByTestId('usage-weekly')).toHaveAttribute('data-level', 'normal')
  await expect(bars.first().getByTestId('usage-weekly-marker')).toHaveAttribute('data-position', 'under')
  await expect(bars.last()).toHaveAttribute('data-window', 'seven_day_opus')
  await expect(bars.last()).toHaveAttribute('data-level', 'danger')

  await item.click()
  const details = page.getByRole('main')
  const used = { '5-hour': '85', Weekly: '30', 'Weekly Opus': '96', 'Weekly Fable': '12' }
  for (const [name, percent] of Object.entries(used)) {
    await expect(details.getByRole('meter', { name: `${name} usage` })).toHaveAttribute('aria-valuenow', percent)
  }
})

test('account usage leaves the weekly fill out when the week is unreported', async ({ page }) => {
  await serve(page, '/account', account([['five_hour', '5-hour', 40]]))
  await page.goto('/#agents')
  const item = await reachStatusItem(page, /^Claude account/)
  const bars = item.getByTestId('usage-bar')
  await expect(bars).toHaveCount(1)
  await expect(bars).toHaveAttribute('data-percent', '40')
  await expect(bars.getByTestId('usage-weekly')).toHaveCount(0)
  await expect(bars.getByTestId('usage-weekly-marker')).toHaveCount(0)
})

test('the API row measures latency to Seti only while the Status list shows, and reports the live stream', async ({
  page,
}) => {
  const pings: number[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/ping') {
      pings.push(Date.now())
    }
  })
  await page.goto('/#agents')
  await expect(healthButton(page)).toBeVisible()
  expect(pings).toHaveLength(0)

  const list = await openStatusList(page)
  const item = list.getByRole('status', { name: 'API up' })
  await expect(item).toContainText('Connected to the Seti server.')
  await expect(item.getByTestId('api-latency')).toHaveText(/^Latency: \d+ ms median, \d+ ms jitter \([5-9] pings\)\.$/)
  await expect(item.getByTestId('api-stream')).toHaveText(/^Live stream: connected, last event \d+s ago\.$/)
  await expect(item).not.toContainText('Cloudflare')

  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  const settled = pings.length
  // Two system polls, 5 s apart, outlast the 2 s interval of a watch that failed to stop.
  for (let poll = 0; poll < 2; poll += 1) {
    await page.waitForRequest((request) => new URL(request.url()).pathname === '/api/system')
  }
  expect(pings).toHaveLength(settled)
})

test('a warning leaves its item quiet in the Status section, a critical one takes the failure colour, and items are 24px tall', async ({
  page,
}) => {
  const summary = (severity: 'warning' | 'critical') => ({
    sampled_at: at(0),
    memory_percent: 60,
    memory_total_bytes: 32 * 1024 ** 3,
    cpu_percent: 30,
    anomalies: 2,
    severity,
    rules: ['load' as const],
    headline: 'Load 17.2 on 8 CPUs',
  })
  let severity: 'warning' | 'critical' = 'warning'
  await page.route('**/api/resources/summary', async (route) =>
    route.fulfill({ json: { data: summary(severity), meta: {} } }),
  )
  const system: SystemInfo = {
    permission_mode: 'auto',
    sandbox: { enabled: true, token_mode: 'agent' },
    build: null,
    disk: NO_DISK_HEALTH,
    memory: NO_MEMORY_FLOOR,
    push: PUSH_OK,
    backup: BACKUP_OFF,
    canary: null,
  }
  await serve(page, '/system', system)
  await page.goto('/#agents')

  const resources = bar(page).getByRole('button', { name: 'Resources' })
  const background = async (item: Locator) => item.evaluate((element) => getComputedStyle(element).backgroundColor)
  const colour = async (item: Locator) => item.evaluate((element) => getComputedStyle(element).color)
  const textOf = async (className: string) =>
    page.evaluate((name) => {
      const probe = document.createElement('span')
      probe.className = name
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }, className)
  await expect(resources).toHaveAttribute('data-tone', 'warning')
  expect(await background(resources)).toBe('rgba(0, 0, 0, 0)')
  expect(await background(healthButton(page))).toBe('rgba(0, 0, 0, 0)')
  expect(await colour(resources)).toBe(await textOf('text-muted-foreground'))

  for (const item of await bar(page).getByRole('button').all()) {
    const box = await item.boundingBox()
    expect(box?.height ?? 0, (await item.getAttribute('aria-label')) ?? '').toBeGreaterThanOrEqual(24)
  }

  severity = 'critical'
  await page.reload()
  await expect(resources).toHaveAttribute('data-tone', 'critical')
  expect(await background(resources)).toBe('rgba(0, 0, 0, 0)')
  await expect.poll(async () => colour(resources)).toBe(await textOf('text-destructive'))
})

test('the Status section holds the health mark, its list the health items, and no per-state agent counts', async ({
  page,
}) => {
  await page.goto('/#agents')
  const health = healthGroup(page)
  await expect(health.getByRole('button', { name: /^Status: / })).toBeVisible()
  await expect(bar(page).getByRole('group', { name: 'EA', exact: true })).toHaveCount(0)
  await expect(eaRow(page)).toBeVisible()
  const list = await openStatusList(page)
  await expect(list.getByRole('status', { name: 'API up' })).toBeVisible()
  await expect(list.getByRole('button', { name: /^Sandbox (on|off)$/ })).toBeVisible()
  await expect(list.getByRole('status', { name: /^Permission mode / })).toBeVisible()
  await expect(bar(page).getByRole('button', { name: /running agents|idle agents|routines/ })).toHaveCount(0)
  await expect(list.getByRole('button', { name: /running agents|idle agents|routines/ })).toHaveCount(0)
})
