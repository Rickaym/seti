import type { Page } from '@playwright/test'
import type { DoctorCheck, DoctorItem, DoctorReport } from '@seti/shared'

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

export const firstDayCard = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Still to set up' })

/** The next read of the doctor's report, started before the page asks for it. */
export const doctorRead = async (page: Page) =>
  page.waitForResponse((res) => res.url().endsWith('/api/system/doctor') && res.request().method() === 'GET')
