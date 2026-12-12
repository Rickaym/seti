import type { AuditEvent } from '@seti/shared'
import { tokenColour } from './support/calm-layout.js'
import { apiData, expect, test } from './support/fixtures.js'
import { agentList } from './support/frame.js'
import { openHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { forgotten, messageSent, seedQuietAgent } from './support/quiet-prs.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a resting agent with a quiet PR gets a muted clock on its row, named in its tooltip', async ({ page }) => {
  const { id, title, number } = await seedQuietAgent('Quiet mark')
  await page.goto('/#home')
  const row = agentList(page).locator(`[data-task-id="${id}"]`)
  const words = `PR #${String(number)} quiet for 4 days`
  const mark = row.getByRole('img', { name: words })
  await expect(mark).toBeVisible()
  await expect(mark).toHaveCSS('color', await tokenColour(page, '--muted-foreground'))
  await expect(row.getByTestId('status-line'), 'the row adds no text').toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Needs you' }).locator(`[data-task-id="${id}"]`)).toHaveCount(0)
  await expect(async () => {
    await page.mouse.move(0, 0)
    await row.getByText(title).hover()
    await expect(openHint(page)).toContainText(words, { timeout: 2000 })
  }, "the row's tooltip names it, since Archive covers the mark under a pointer").toPass()
})

test('Home lists a forgotten agent, and Ask sends it the standard message as the user', async ({ page }) => {
  const { id, title, number, url } = await seedQuietAgent('Quiet ask')
  await page.goto('/#home')
  const entry = forgotten(page).locator(`[data-task-id="${id}"]`)
  await expect(entry).toContainText(title)
  await expect(entry).toContainText(`PR #${String(number)} quiet for 4 days`)

  const sent = messageSent(page, id)
  await entry.getByRole('button', { name: `Ask ${title} to pick it up` }).click()
  const body = (await sent).postDataJSON() as { prompt: string }
  expect(body.prompt).toBe(
    `Your pull request ${url} has gone quiet. Please check where it stands and take it forward, or tell me what it waits on.`,
  )
  await expect(entry, 'its turn counts as activity').toHaveCount(0)
  await expect(agentList(page).locator(`[data-task-id="${id}"] [data-quiet-pr]`)).toHaveCount(0)
})

test('Dismiss hides a forgotten PR for a week and records it as the user', async ({ page, request }) => {
  const { id, title, url } = await seedQuietAgent('Quiet dismiss')
  await page.goto('/#home')
  const entry = forgotten(page).locator(`[data-task-id="${id}"]`)
  await entry.getByRole('button', { name: `Dismiss ${title} for a week` }).click()
  await expect(entry).toHaveCount(0)
  await expect(agentList(page).locator(`[data-task-id="${id}"] [data-quiet-pr]`)).toHaveCount(0)
  const { events } = await apiData<{ events: AuditEvent[] }>(request, '/audit?kind=task.quiet_pr_dismissed')
  expect(events.find((event) => event.subject_id === id)).toMatchObject({ actor: 'user', detail: { url } })
})
