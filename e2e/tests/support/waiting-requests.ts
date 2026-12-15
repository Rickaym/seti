import type { Page } from '@playwright/test'
import { seedIdleAgent } from './agent-chrome.js'

/** The words Seti reads from the held call, and the agent's own description of it. */
export const WAITING_CALL = { summary: 'git push origin fix/login', description: 'Ship the login fix' }

/**
 * Seeds an idle agent and serves one call of it waiting on the user, so Settings, Permissions
 * lists it under Waiting for you. Returns the agent's title.
 */
export async function serveWaitingCall(page: Page): Promise<string> {
  const title = 'Login fix'
  const id = await seedIdleAgent(title)
  const waiting = {
    id: 'e2e-waiting-call',
    task_id: id,
    tool_name: 'Bash',
    kind: 'tool',
    ...WAITING_CALL,
    state: 'pending',
    created_at: new Date().toISOString(),
  }
  await page.route('**/api/permissions/requests', async (route) =>
    route.fulfill({ json: { data: [waiting], meta: {} } }),
  )
  return title
}
