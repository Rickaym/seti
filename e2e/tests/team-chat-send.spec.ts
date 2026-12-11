import type { Page } from '@playwright/test'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { startLayout } from './support/frame.js'
import { refusedPosts, SLOW_POST_MS, slowPosts } from './support/team-send.js'

test.use({ allowedHttpStatuses: [400], failureToasts: true })

const panel = (page: Page) => page.getByRole('complementary', { name: 'Group chat' })
const log = (page: Page) => panel(page).getByRole('log', { name: 'Group messages' })
const composer = (page: Page) => panel(page).getByRole('combobox', { name: 'Message the group' })
const status = (page: Page) => panel(page).getByRole('status', { name: 'Group chat status' })

async function openChat(page: Page): Promise<void> {
  await page.goto('/#agents')
  await page.keyboard.press('Control+Shift+L')
  await expect(composer(page)).toBeVisible()
}

test('Send clears the box and shows the message at once while the server answers slowly', async ({ page }) => {
  const posts = await slowPosts(page)
  await openChat(page)
  const text = unique('Quick group note')

  await composer(page).fill(text)
  await composer(page).press('Enter')
  await composer(page).press('Enter')
  await expect(composer(page)).toHaveValue('', { timeout: SLOW_POST_MS / 2 })
  await expect(log(page).getByText(text)).toHaveCount(1, { timeout: SLOW_POST_MS / 2 })
  await composer(page).pressSequentially('Next thought')

  await expect(status(page)).toHaveText('Posted')
  await expect(log(page).getByText(text)).toHaveCount(1)
  await expect(composer(page)).toHaveValue('Next thought')
  expect(posts()).toBe(1)
})

test('Send in the Calm layout clears the box at once too', async ({ page, context }) => {
  await startLayout(context, 'calm')
  await slowPosts(page)
  await openChat(page)
  const text = unique('Calm group note')

  await composer(page).fill(text)
  await composer(page).press('Enter')
  await expect(composer(page)).toHaveValue('', { timeout: SLOW_POST_MS / 2 })
  await expect(log(page).getByText(text)).toHaveCount(1, { timeout: SLOW_POST_MS / 2 })
  await expect(status(page)).toHaveText('Posted')
  await expect(log(page).getByText(text)).toHaveCount(1)
})

test('a refused send puts the text back with a failure toast that stays', async ({ page }) => {
  await refusedPosts(page, 'The group chat is closed for maintenance')
  await openChat(page)
  const text = unique('Refused group note')

  await composer(page).fill(text)
  await composer(page).press('Enter')
  await expect(composer(page)).toHaveValue('', { timeout: SLOW_POST_MS / 2 })
  await composer(page).pressSequentially('typed meanwhile')

  const toast = toasts(page).filter({ hasText: 'The group chat is closed for maintenance' })
  await expect(toast).toBeVisible()
  await expect(composer(page)).toHaveValue(`${text}\ntyped meanwhile`)
  await expect(log(page).getByText(text)).toHaveCount(0)
})
