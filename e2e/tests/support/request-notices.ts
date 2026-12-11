import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { COMMAND_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'
import { statusBar } from './frame.js'

/** The stack of request notifications. */
export const notices = (page: Page): Locator => page.getByRole('region', { name: 'Notifications' })

/** Whether the page has a phone's layout, where notifications wait in a bar and a sheet. */
export const phoneLayout = (page: Page): boolean => (page.viewportSize()?.width ?? 1440) < 768

/**
 * On a phone, opens the sheet of full notification cards from the bar, unless it is open, and
 * waits for its answers to arm; elsewhere the cards show already and this does nothing.
 */
export async function showNotices(page: Page): Promise<void> {
  if (!phoneLayout(page)) {
    return
  }
  const sheet = page.getByRole('dialog', { name: 'Notifications' })
  if (!(await sheet.isVisible())) {
    await page
      .locator('[data-notice-bar]')
      .getByRole('button', { name: /^Notifications: / })
      .tap()
  }
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('[data-notice-key] [aria-disabled="true"]'))
    .toHaveCount(0, { timeout: 1500 })
    .catch(() => undefined)
}

/** One request notification, by the shared label of what it asks and the agent that asks. */
export const notice = (page: Page, label: string, agent: string): Locator =>
  notices(page).getByRole('region', { name: `${label} from ${agent}`, exact: true })

/** A benign command no rule allows, so its agent waits on the user. */
export const BENIGN_COMMAND = 'pnpm test --filter ui'

/** Starts a fake agent whose Bash call of `command` waits on the user. */
export async function commandAgent(request: APIRequestContext, name: string, command: string): Promise<Task> {
  const response = await request.post('/api/tasks', {
    data: { title: unique(name), prompt: `Please ${COMMAND_PROMPT} ${command}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).toMatch(/^Asks to use Bash/)
  return apiData<Task>(request, `/tasks/${id}`)
}

/** Whether two boxes share any area. */
function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Expects no notification to cover a visible composer or the status bar; a phone's sheet may. */
export async function expectClearOfComposers(page: Page): Promise<void> {
  if (phoneLayout(page)) {
    return
  }
  const cards = await notices(page).locator('[data-notice-key]').all()
  const covered = [...(await page.locator('[data-composer]').all()), statusBar(page)]
  for (const card of cards) {
    const box = await card.boundingBox()
    expect(box, 'a notification shows').not.toBeNull()
    for (const other of covered) {
      const under = (await other.isVisible()) ? await other.boundingBox() : null
      if (box !== null && under !== null) {
        expect(overlaps(box, under), 'a notification covers a composer or the status bar').toBe(false)
      }
    }
  }
}

/** Expects a notice with `text` to show: a card, or on a phone a card in the sheet, closed after. */
export async function expectNotice(page: Page, text: string): Promise<void> {
  if (!phoneLayout(page)) {
    await expect(page.locator('[data-notice="toast"]').filter({ hasText: text })).toBeVisible()
    return
  }
  await showNotices(page)
  const sheet = page.getByRole('dialog', { name: 'Notifications' })
  await expect(sheet.locator('[data-notice="toast"]').filter({ hasText: text })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
}
