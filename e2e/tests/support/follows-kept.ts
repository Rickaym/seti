import type { Page } from '@playwright/test'
import { openAgentSettings } from './agent-settings.js'
import { expect } from './fixtures.js'
import { seedFollower } from './slack-settings.js'
import { shot } from './thread-replies.js'

const press = async (page: Page, name: string | RegExp, tap: boolean, role: 'button' | 'radio' | 'menuitemradio') => {
  const control = page.getByRole(role, { name, exact: typeof name === 'string' }).last()
  await (tap ? control.tap() : control.click())
}

/** An agent following #deploys, its Team tab open on the threads it follows. */
export async function openFollower(page: Page, title: string, channel: string): Promise<string> {
  const id = await seedFollower(title, channel)
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Team')
  await expect(page.getByTestId('task-threads')).toContainText('ends in 21 h')
  return id
}

/** The row's lifetime menu keeps #deploys for good, and the row then reads kept. */
export async function keepRow(page: Page, tap: boolean): Promise<void> {
  const threads = page.getByTestId('task-threads')
  await press(page, 'How long #deploys stays followed', tap, 'button')
  const menu = page.getByRole('menu')
  await expect(menu).toHaveCSS('opacity', '1')
  const box = await menu.boundingBox()
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0)
  await shot(page, 'follow-lifetime-menu')
  await press(page, /^Kept/, tap, 'menuitemradio')
  await expect(threads).toContainText('kept')
  await expect(threads).not.toContainText('ends in')
  await shot(page, 'follow-kept-row')
}

/** Own follows switches to Week and stays so after a reload. */
export async function setOwnDefault(page: Page, id: string, tap: boolean): Promise<void> {
  const own = page.getByRole('radiogroup', { name: 'Own follows last' })
  await expect(own.getByRole('radio', { name: 'Day' })).toHaveAttribute('aria-checked', 'true')
  const week = own.getByRole('radio', { name: 'Week' })
  await (tap ? week.tap() : week.click())
  await expect(week).toHaveAttribute('aria-checked', 'true')
  await page.reload()
  await expect(page).toHaveURL(new RegExp(id))
  await openAgentSettings(page, 'Team')
  await expect(
    page.getByRole('radiogroup', { name: 'Own follows last' }).getByRole('radio', { name: 'Week' }),
  ).toHaveAttribute('aria-checked', 'true')
  await shot(page, 'follow-own-default')
}

/** Follow adds a Slack channel the agent never wrote in, Kept by default. */
export async function addKeptChannel(page: Page, channel: string, tap: boolean): Promise<void> {
  await press(page, 'Follow', tap, 'button')
  const dialog = page.getByRole('dialog', { name: 'Follow a chat or thread' })
  await expect(dialog.getByRole('radio', { name: 'Kept' })).toHaveAttribute('aria-checked', 'true')
  await dialog.getByLabel('Link or id').fill(`https://acme.slack.com/archives/${channel}`)
  const add = dialog.getByRole('button', { name: 'Follow' })
  await expect(add).toBeEnabled()
  await shot(page, 'follow-add-dialog')
  await (tap ? add.tap() : add.click())
  await expect(dialog).toHaveCount(0)
  const row = page.getByTestId('task-threads').getByRole('listitem').filter({ hasText: channel })
  await expect(row).toContainText('0 messages (10 an hour at most)')
  await expect(row).toContainText('kept')
  await shot(page, 'follow-added-channel')
}
