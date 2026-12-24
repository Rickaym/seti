import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { paths } from './env.js'
import { BURST_COMMANDS, BURST_DONE, burstPrompt, releaseStep } from './fake-steps.js'
import { expect, unique } from './fixtures.js'

export const QUEUED = 'Then rename the config loader'

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })
export const reply = (page: Page) => page.getByRole('combobox', { name: 'Reply' })
const ownRow = (page: Page) => page.locator('[data-own-message]').filter({ hasText: QUEUED })

/** An agent running a stepped turn, which says nothing more until the test releases its steps. */
export async function steppedAgent(page: Page, label: string): Promise<{ id: string; gate: string }> {
  const gate = fs.mkdtempSync(path.join(paths.root, 'queued-order-gate-'))
  const response = await page.request.post('/api/tasks', {
    data: { title: unique(label), prompt: burstPrompt(gate), sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page)).toContainText('Running the checks.')
  return { id, gate }
}

/** Waits until the message is stored as queued, then lets the turn speak on and end. */
export async function finishTurn(page: Page, gate: string): Promise<void> {
  await expect(ownRow(page)).toContainText('queued')
  for (const n of BURST_COMMANDS.keys()) {
    releaseStep(gate, n)
  }
  await expect(transcript(page).getByText(BURST_DONE)).toBeVisible()
}

const follows = async (later: Locator, earlier: Locator) =>
  later.evaluate(
    (el, before) => (before.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    await earlier.elementHandle(),
  )

/** The agent took the message after the turn's last words, so it shows below them. */
export async function expectBelowTurn(page: Page): Promise<void> {
  await expect(ownRow(page)).not.toContainText('queued')
  await expect(transcript(page).getByText('Done.', { exact: true })).toBeVisible()
  await expect.poll(async () => follows(ownRow(page), transcript(page).getByText(BURST_DONE))).toBe(true)
  await expect.poll(async () => follows(transcript(page).getByText('Done.', { exact: true }), ownRow(page))).toBe(true)
}
