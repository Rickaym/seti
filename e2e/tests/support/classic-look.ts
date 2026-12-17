import type { Page } from '@playwright/test'
import type { UserSettings } from '@seti/shared'
import { seedCalmChat } from './calm-chat.js'
import { openSeedDb } from './db.js'
import { apiData, expect } from './fixtures.js'

/** The Classic look's switch on Settings, General. */
export const classicSwitch = (page: Page) => page.getByRole('main').getByRole('switch', { name: 'Classic look' })

/** Turns the look on or off from Appearance and waits until Seti keeps it for every device. */
export async function switchClassic(page: Page, on: boolean): Promise<void> {
  await page.goto('/#settings/general')
  await classicSwitch(page).scrollIntoViewIfNeeded()
  await classicSwitch(page).click()
  await expect(classicSwitch(page)).toHaveAttribute('aria-checked', String(on))
  const html = expect(page.locator('html'))
  await (on ? html.toHaveAttribute('data-look', 'classic') : html.not.toHaveAttribute('data-look'))
  await expect
    .poll(async () => (await apiData<UserSettings>(page.request, '/user')).theme?.look ?? 'calm')
    .toBe(on ? 'classic' : 'calm')
}

/** A coloured idle agent with the seeded chat, so its row has a stripe and its chat a bubble. */
export async function seedClassicAgent(title: string): Promise<string> {
  const id = await seedCalmChat(title)
  const db = openSeedDb()
  await db.run('UPDATE task SET color = ? WHERE id = ?', '#4f7fe8', id)
  await db.close()
  return id
}

/** The computed styles the look changes on one open agent, to compare one state with another. */
export async function lookMarks(page: Page, id: string): Promise<Record<string, string>> {
  await expect(page.getByRole('main').locator('[data-own-bubble]').first()).toBeAttached()
  return page.evaluate((agent) => {
    const style = (selector: string, ...names: string[]) => {
      const el = document.querySelector(selector)
      const shown = el === null ? null : getComputedStyle(el)
      return names.map((name) => [`${selector} ${name}`, shown?.getPropertyValue(name) ?? 'missing'] as const)
    }
    const row = `[data-task-id="${agent}"] [data-agent-row]`
    const files = document.querySelector('main [data-slot="agent-header"] button[aria-label="Files"]')
    return Object.fromEntries([
      ...style('html', 'font-family'),
      ...style('[data-testid="message-box"]', 'border-radius', 'box-shadow'),
      ...style('[data-own-bubble]', 'width', 'margin-left', 'border-top-width', 'background-color', 'border-radius'),
      ...style('main section[aria-label="Transcript"] > div', 'max-width'),
      ...style(row, 'border-radius', 'border-bottom-width', 'box-shadow'),
      ...style('main [data-slot="agent-header"] span[data-status-mark]', 'text-transform', 'background-color'),
      ['Files words', files?.textContent ?? 'missing'] as const,
    ])
  }, id)
}
