import type { Page } from '@playwright/test'
import { canaryLine, type LaunchCanary, type SystemInfo } from '@seti/shared'

type Found = Omit<LaunchCanary, 'line'>

const withLine = (found: Found): LaunchCanary => ({ ...found, line: canaryLine(found) })

const PROBLEM = "/bin/claude exited 1: bwrap: Can't mkdir parents for /home/u/work: Permission denied"

/** A canary after an upgrade where a moved agent's sandbox could not start its runtime. */
export const FAILED_CANARY = withLine({
  state: 'failed',
  trigger: 'upgrade',
  at: new Date().toISOString(),
  reason: `"Fix the login bug": ${PROBLEM}`,
  launches: [{ task_id: 'agent-1', title: 'Fix the login bug', runtime: 'claude', problem: PROBLEM }],
})

/** A canary on a host without bubblewrap, which is a normal state, not a failure. */
export const UNAVAILABLE_CANARY = withLine({
  state: 'unavailable',
  trigger: 'start',
  at: new Date().toISOString(),
  reason: 'bubblewrap is not installed',
  launches: [],
})

/** Answers the system read with the real data and the given launch canary. */
export async function serveCanary(page: Page, canary: LaunchCanary): Promise<void> {
  await page.route('**/api/system', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: SystemInfo }
    await route.fulfill({
      json: { ...real, data: { ...real.data, sandbox: { ...real.data.sandbox, enabled: true }, canary } },
    })
  })
}
