import { randomUUID } from 'node:crypto'
import { openAgentSettings, showSection } from './support/agent-settings.js'
import { CODEX_COMMAND, seedCodexAgent } from './support/codex.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'

test("a Codex agent's request offers Allow and Deny only, and its settings say what it lacks", async ({ page }) => {
  const db = openSeedDb()
  await db.idleTask(randomUUID(), unique('Claude beside it'), paths.checkout, new Date().toISOString())
  await db.close()
  const id = await seedCodexAgent(unique('Codex tests'))
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  const card = main.getByRole('region', { name: 'Permission request for Bash' })
  await expect(card).toContainText(CODEX_COMMAND)
  await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Deny' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Always' })).toHaveCount(0)
  await expect(card.getByPlaceholder('Note if you deny'), 'Codex cannot pass a note on').toHaveCount(0)
  await expect(main.getByRole('img', { name: 'Codex, gpt-5.5' }).first(), 'shown while runtimes mix').toBeVisible()
  const rows = page.locator(`[data-task-id="${id}"] [data-agent-row]`)
  await expect(rows.first()).toBeVisible()
  await expect(rows.getByRole('img', { name: 'Codex, gpt-5.5' })).toHaveCount(0)

  const mode = main.getByRole('button', { name: 'Mode: Rules decide' })
  await mode.click()
  const rules = page.getByRole('switch', { name: 'Rules decide for all Codex agents' })
  await expect(rules).toBeChecked()
  await rules.click()
  await expect(main.getByRole('button', { name: 'Mode: Ask every time' })).toBeVisible()
  await expect(page.getByText(/Turning this on can run pending calls/)).toBeVisible()
  await rules.click()
  await expect(mode).toBeVisible()
  await page.keyboard.press('Escape')

  const reply = main.getByRole('combobox', { name: 'Reply' })
  await expect(reply).toHaveAttribute('placeholder', 'Message the agent')
  await reply.fill('/')
  const status = page.getByRole('status', { name: 'Composer status' })
  await expect(status, "a Codex agent takes Seti's setting commands").toContainText('Type a command name')
  await reply.fill('')

  const dialog = await openAgentSettings(page, 'Access')
  await expect(dialog.getByTestId('bypass')).toHaveCount(0)
  await expect(dialog.getByTestId('bypass')).toHaveCount(0)
  await expect(dialog.getByRole('switch', { name: 'Rules decide for all Codex agents' })).toBeChecked()
  const session = await showSection(dialog, 'Session')
  await expect(session).toContainText('Codex, high')
  await expect(session).toContainText(/Estimated from OpenAI prices as of \d{4}-\d{2}-\d{2}/)
})
