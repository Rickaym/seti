import type { Page } from '@playwright/test'
import { settingsDialog } from './support/agent-settings.js'
import { CALM_CHAT, messageBox, seedCalmChat } from './support/calm-chat.js'
import { pickMore } from './support/calm-header.js'
import { fontOf } from './support/calm-layout.js'
import { expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectStopped, heldAgent } from './support/queued-stop.js'
import { stream } from './support/transcript-loading.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })
const column = (page: Page) => transcript(page).locator(':scope > div')
const reply = (page: Page) => page.getByRole('combobox', { name: 'Reply' })

/** The column sits in the middle of the transcript, and the user's bubble at its right. */
async function expectCentred(page: Page): Promise<void> {
  const pane = await transcript(page).boundingBox()
  const box = await column(page).boundingBox()
  const bubble = await transcript(page).locator('[data-own-message] [data-find-text]').boundingBox()
  if (pane === null || box === null || bubble === null) {
    throw new Error('the column is not laid out')
  }
  const left = box.x - pane.x
  const right = pane.x + pane.width - (box.x + box.width)
  expect(Math.abs(left - right)).toBeLessThan(16)
  expect(bubble.x + bubble.width).toBeGreaterThan(box.x + box.width - 2)
  expect(bubble.width).toBeLessThan(box.width * 0.8)
}

test('the chat reads in one centred column with the prose in the reading typeface', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm column'))
  await page.goto(`/#agents/${id}`)
  const outro = transcript(page).locator('p').filter({ hasText: CALM_CHAT.outro })
  await expect(outro).toBeVisible()
  await expect(column(page)).toHaveCSS('max-width', '720px')
  expect(await fontOf(outro)).toContain('Source Serif')

  await expectCentred(page)
  const size = await outro.evaluate((node) => getComputedStyle(node).fontSize)
  await expect(transcript(page).locator('[data-own-message] [data-find-text]').first()).toHaveCSS('font-size', size)
  const header = page.getByRole('main').locator('[data-status-mark]').first()
  await expect(header).toHaveText('Idle')
  await expect(page.getByRole('main').getByRole('button', { name: 'Terminal', exact: true })).toBeVisible()
})

test('the message box holds attach, model and mode, which open their settings', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm box'))
  await page.goto(`/#agents/${id}`)
  const composer = messageBox(page)
  await expect(composer.getByRole('button', { name: 'Attach' })).toBeVisible()
  await expect(reply(page)).toHaveAttribute('placeholder', 'Message the agent')
  await expect(composer.getByText('Enter sends, Ctrl+Enter adds a line. / commands, ! shell')).toBeVisible()
  const send = composer.getByRole('button', { name: 'Send', exact: true })
  await expect(send).toBeDisabled()
  await reply(page).fill('Draft that waits')
  await expect(send).toBeEnabled()

  await composer.getByRole('button', { name: 'Mode: Ask first' }).click()
  const mode = page.getByRole('dialog', { name: 'Mode' })
  await expect(mode.getByRole('switch', { name: 'Bypass' })).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(mode).toHaveCount(0)

  await composer.getByRole('button', { name: 'Model: Default model' }).click()
  const models = page.getByRole('menu', { name: 'Model' })
  await expect(models.getByRole('menuitemcheckbox', { name: 'Default model' })).toBeChecked()
  await models.getByRole('menuitem', { name: 'Session settings' }).click()
  const dialog = settingsDialog(page)
  await expect(dialog.getByRole('tab', { name: 'Session', exact: true })).toHaveAttribute('aria-selected', 'true')
})

test('Stop replaces Send while the agent works and stops the turn', async ({ page }) => {
  await heldAgent(page, 'Calm stop')
  const composer = messageBox(page)
  const stop = composer.getByRole('button', { name: 'Stop the agent' })
  await expect(stop).toBeVisible()
  await expect(composer.getByRole('button', { name: 'Queue message' })).toHaveCount(0)
  await expect(page.getByRole('main').locator('[data-status-mark]').first()).toHaveText('Running')

  await reply(page).fill('Then tidy the docs')
  await expect(stop).toHaveCount(0)
  await expect(composer.getByRole('button', { name: 'Queue message' })).toBeVisible()
  await expect(composer.getByRole('button', { name: 'Interrupt and send' })).toBeVisible()
  await reply(page).fill('')

  await stop.click()
  await expectStopped(page)
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
})

test('find floats over the column without moving it, and the skeleton fills the column', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm find'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(CALM_CHAT.outro)).toBeVisible()
  const before = await transcript(page).boundingBox()
  await pickMore(page, 'Find in this chat')
  const bar = page.getByTestId('chat-find')
  await expect(bar).toBeVisible()
  await expect(bar).toHaveCSS('position', 'absolute')
  expect((await transcript(page).boundingBox())?.y).toBe(before?.y)
  await page.getByTestId('chat-find-input').fill('cursor')
  await expect(page.getByTestId('chat-find-count')).toHaveText(/of/)
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)

  let release = (): void => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(stream(id), async (route) => {
    await held
    await route.continue()
  })
  await page.reload()
  const skeleton = page.getByRole('status', { name: 'Loading transcript' })
  await expect(skeleton).toBeVisible()
  const width = (await column(page).boundingBox())?.width ?? 0
  expect(width).toBeLessThanOrEqual(720)
  release()
  await expect(skeleton).toHaveCount(0)
})

test('the message box laps the transcript, so text ends behind the box', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm lap'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).locator('p').filter({ hasText: CALM_CHAT.outro })).toBeVisible()
  const pane = await transcript(page).boundingBox()
  const box = await messageBox(page).getByTestId('message-box').boundingBox()
  if (pane === null || box === null) {
    throw new Error('the chat is not laid out')
  }
  expect(pane.y + pane.height).toBeGreaterThan(box.y + 8)
  expect(pane.y + pane.height).toBeLessThan(box.y + box.height)
})

test('the message box is centred on the column of a transcript that scrolls', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm centre'))
  await page.setViewportSize({ width: 1280, height: 420 })
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).locator('p').filter({ hasText: CALM_CHAT.outro })).toBeVisible()
  expect(await transcript(page).evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  const text = await column(page).boundingBox()
  const box = await messageBox(page).getByTestId('message-box').boundingBox()
  if (text === null || box === null) {
    throw new Error('the chat is not laid out')
  }
  expect(Math.abs(text.x + text.width / 2 - (box.x + box.width / 2))).toBeLessThan(1)
  expect(Math.abs(text.width - box.width)).toBeLessThan(1)
})
