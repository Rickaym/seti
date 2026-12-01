import type { APIRequestContext, Page } from '@playwright/test'
import type { AuditPage } from '@seti/shared'
import { apiData } from './fixtures.js'

const SLOW_MS = 600

export const reply = (page: Page) => page.getByRole('main').getByRole('combobox', { name: 'Reply' })
export const commandCard = (page: Page, name: string) => page.getByRole('group', { name: `Command /seti:${name}` })

/** Delays each request to `path`, so a second press lands while the first is on its way. */
export async function slowAndCount(page: Page, path: string): Promise<() => number> {
  let sent = 0
  await page.route(`**/api/tasks/*/${path}`, async (route) => {
    sent += 1
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
    await route.continue()
  })
  return () => sent
}

/** The session restarts audited for one agent. */
export async function restartsOf(request: APIRequestContext, id: string): Promise<number> {
  const page = await apiData<AuditPage>(request, '/audit?kind=task.session_restarted&limit=200')
  return page.events.filter((event) => event.subject_id === id).length
}
