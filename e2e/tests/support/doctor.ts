import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { DoctorCheck, DoctorItem, DoctorReport } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { unique } from './fixtures.js'

const check = (id: string, section: string, state: DoctorCheck['state'], label: string): DoctorCheck => ({
  id,
  section,
  state,
  label,
  fix: null,
})

/** A fresh install: push and a first agent missing, a host check failing, the rest passing or off. */
export const FIRST_DAY: DoctorReport = {
  checked_at: new Date().toISOString(),
  checks: [
    check('sign-in-1', 'Sign-in', 'info', 'no public hostname: the local token and paired devices sign in'),
    check(
      'push',
      'Notifications',
      'warn',
      'no device takes push notifications, so an agent that needs you waits unseen',
    ),
    { ...check('first-agent', 'Agents', 'warn', 'no agent yet: start one on a repo'), fix: 'New agent' },
    check('backup', 'Backups', 'info', 'backups off'),
    check('runtime-1', 'Runtime', 'ok', 'node 24.11.0'),
    {
      ...check('sandbox-1', 'Sandbox', 'fail', 'bwrap cannot create user namespaces'),
      fix: 'sudo sysctl kernel.userns=1',
    },
  ],
  missing: [
    {
      id: 'section-sandbox',
      label: 'Sandbox',
      reason: 'bwrap cannot create user namespaces',
      state: 'fail',
      place: 'doctor',
    },
    {
      id: 'push',
      label: 'Push',
      reason: 'no device takes push notifications, so an agent that needs you waits unseen',
      state: 'warn',
      place: 'notifications',
    },
    {
      id: 'first-agent',
      label: 'First agent',
      reason: 'no agent yet: start one on a repo',
      state: 'warn',
      place: 'start',
    },
  ],
}

/** The report with only these items missing, as the install improves or something new fails. */
export const missingOnly = (ids: readonly string[]): DoctorReport => ({
  ...FIRST_DAY,
  missing: FIRST_DAY.missing.filter((item: DoctorItem) => ids.includes(item.id)),
})

/** Serves whatever report `current` returns at the time of each read, so a spec can change it. */
export async function serveDoctor(page: Page, current: () => DoctorReport): Promise<void> {
  await page.route('**/api/system/doctor', async (route) => route.fulfill({ json: { data: current() } }))
}

/** Home as on a brand-new install: no agent, live or archived. */
export async function serveNoAgents(page: Page): Promise<void> {
  await page.route('**/api/tasks', async (route) => route.fulfill({ json: { data: [] } }))
  await page.route('**/api/tasks/archived', async (route) => route.fulfill({ json: { data: [] } }))
}

/** An idle agent, so Home is past the install's first day. */
export async function seedAgent(): Promise<void> {
  const db = openSeedDb()
  await db.idleTask(randomUUID(), unique('Setup agent'), paths.checkout, new Date().toISOString())
  await db.close()
}

/** The first-day card at the top of Home, shown while the install has no agent. */
export const firstDayCard = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Still to set up' })

/** The caution button on Home's title row, named with the item count. */
export const setupButton = (page: Page) => page.getByRole('main').getByRole('button', { name: /^Still to set up/ })

/** The list the caution button opens: a popover, or a bottom sheet on a phone. */
export const setupList = (page: Page) => page.getByRole('dialog', { name: 'Still to set up' })

/** The next read of the doctor's report, started before the page asks for it. */
export const doctorRead = async (page: Page) =>
  page.waitForResponse((res) => res.url().endsWith('/api/system/doctor') && res.request().method() === 'GET')
