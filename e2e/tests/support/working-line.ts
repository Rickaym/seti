import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { paths } from './env.js'
import { BURST_DONE, releaseStep, SAID_CALLS, saidPrompt } from './fake-steps.js'
import { expect, unique } from './fixtures.js'

type SaidCall = (typeof SAID_CALLS)[number]

/** What a call's line in the group's header reads: its own sentence, else the command it runs. */
const liveLine = ({ command, description }: SaidCall) => description ?? command

/** What a call's own row reads: its own sentence, else the command after the verb. */
const rowLine = ({ command, description }: SaidCall, live: boolean) =>
  description ?? `${live ? 'Running' : 'Ran'} ${command}`

const transcript = (page: Page) => page.getByRole('region', { name: 'Transcript' })

/** The one-line text of a call or of the group's latest call is cut, not wrapped. */
export async function clipped(line: Locator): Promise<boolean> {
  return line.evaluate((el) => el.scrollWidth > el.clientWidth)
}

/** Starts the burst whose calls say what they are for; the result of call n waits for step n. */
async function startSaid(request: APIRequestContext): Promise<{ id: string; gate: string }> {
  const gate = fs.mkdtempSync(path.join(paths.root, 'said-gate-'))
  const response = await request.post('/api/tasks', {
    data: { title: unique('Said checks'), prompt: saidPrompt(gate), sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  return { id, gate }
}

/** Plays the burst to its end, checking at each call that the live line names it by its sentence. */
export async function playSaid(page: Page, request: APIRequestContext): Promise<Locator> {
  const { id, gate } = await startSaid(request)
  await page.goto(`/#agents/${id}`)
  const pane = transcript(page)
  const [first, ...rest] = SAID_CALLS
  if (first === undefined) {
    throw new Error('the burst has no calls')
  }
  const lone = pane.locator('details').filter({ hasText: rowLine(first, true) })
  await expect(lone.getByTestId('tool-sentence')).toHaveText(rowLine(first, true))
  await expect(lone.locator('summary')).not.toContainText(first.command)
  await expect(lone.getByTestId('tool-running')).toBeVisible()

  const group = pane.getByTestId('tool-group')
  const last = group.getByTestId('tool-group-last')
  for (const [n, call] of rest.entries()) {
    releaseStep(gate, n)
    await expect(last).toHaveText(liveLine(call))
    await expect(group.getByTestId('tool-group-running')).toBeVisible()
    if (call.description !== undefined) {
      await expect(group.getByRole('button')).not.toContainText(call.command)
      const font = async (target: Locator) => target.evaluate((el) => getComputedStyle(el).fontFamily)
      expect(await font(last), 'a sentence reads as text, not code').toBe(
        await font(group.getByTestId('tool-group-label')),
      )
    }
  }
  releaseStep(gate, SAID_CALLS.length - 1)
  await expect(pane.getByText(BURST_DONE)).toBeVisible()
  await expect(group.getByTestId('tool-group-running')).toHaveCount(0)
  return group
}

/** Each row of the opened group: one line, the sentence alone or the command alone. */
export async function expectRows(group: Locator): Promise<void> {
  const rows = group.locator('details')
  await expect(rows).toHaveCount(SAID_CALLS.length)
  await expect(group.getByTestId('tool-sentence')).toHaveText(SAID_CALLS.map((call) => rowLine(call, false)))
  for (const [n, call] of SAID_CALLS.entries()) {
    if (call.description !== undefined) {
      await expect(rows.nth(n).locator('summary')).not.toContainText(call.command)
    }
  }
}

/** An opened row shows its sentence once, then the full command as code, then the output. */
export async function expectOpened(row: Locator, call: SaidCall): Promise<void> {
  await expect(row.locator('pre').first()).toContainText(call.command)
  await expect(row.getByRole('button', { name: 'Copy command' })).toBeVisible()
  await expect(row.getByText(`${call.command}: ok`)).toBeVisible()
  if (call.description !== undefined) {
    await expect(row.getByText(call.description, { exact: true })).toHaveCount(1)
  }
}
