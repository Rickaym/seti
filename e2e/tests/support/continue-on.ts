import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'

/** Seeds an idle agent recorded as a Codex agent that never ran a session. */
export async function seedIdleCodexAgent(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  try {
    await db.idleTask(id, title, paths.checkout, new Date().toISOString())
    await db.run(`UPDATE task SET runtime = 'codex', requested_model = 'gpt-5.5' WHERE id = ?`, id)
  } finally {
    await db.close()
  }
  return id
}

/** Seeds an idle Claude Code agent that asked for `model`. */
export async function seedIdleClaudeAgent(title: string, model: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  try {
    await db.idleTask(id, title, paths.checkout, new Date().toISOString())
    await db.run(`UPDATE task SET requested_model = ? WHERE id = ?`, model, id)
  } finally {
    await db.close()
  }
  return id
}

/** The agent settings' runtime picker, which moves the agent once a runtime is chosen. */
export const continueOnPicker = (page: Page) => page.getByRole('combobox', { name: 'Continue on' })

/** The names of the model menu's runtime groups, in the order it lists them. */
export const modelGroupNames = async (menu: Locator): Promise<string[]> =>
  menu.getByRole('group').evaluateAll((groups) => groups.map((group) => group.getAttribute('aria-label') ?? ''))

/** The message box's model menu, opened from its model pill: every runtime's models at once. */
export async function openModelMenu(page: Page, tap = false): Promise<Locator> {
  const pill = page
    .getByRole('main')
    .getByTestId('message-box')
    .getByRole('button', { name: /^Model: / })
  await expect(pill, 'the Model button opens the menu once the models have loaded').toHaveAttribute(
    'aria-haspopup',
    'menu',
  )
  await (tap ? pill.tap() : pill.click())
  return page.getByRole('menu', { name: 'Model' })
}
