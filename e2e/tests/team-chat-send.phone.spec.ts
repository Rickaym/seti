import type { Page } from '@playwright/test'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import { refusedPosts, SLOW_POST_MS, slowPosts } from './support/team-send.js'

test.use({ allowedHttpStatuses: [400], failureToasts: true })

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Group chat' })
const log = (page: Page) => sheet(page).getByRole('log', { name: 'Group messages' })
const composer = (page: Page) => sheet(page).getByRole('combobox', { name: 'Message the group' })
const send = (page: Page) => sheet(page).getByRole('button', { name: 'Send to the group' })

async function openChat(page: Page): Promise<void> {
  await page.goto('/#agents')
  await appHeader(page).getByTestId('team-chat-toggle').tap()
  await expect(composer(page)).toBeVisible()
}

test('Send on a phone clears the box and shows the message at once', async ({ page }) => {
  const posts = await slowPosts(page)
  await openChat(page)
  const text = unique('Phone group note')

  await composer(page).fill(text)
  await send(page).tap()
  await expect(composer(page)).toHaveValue('', { timeout: SLOW_POST_MS / 2 })
  await expect(log(page).getByText(text)).toHaveCount(1, { timeout: SLOW_POST_MS / 2 })
  await expect(send(page)).toBeDisabled()

  await expect(sheet(page).getByRole('status', { name: 'Group chat status' })).toHaveText('Posted')
  await expect(log(page).getByText(text)).toHaveCount(1)
  expect(posts()).toBe(1)
})

test('a refused send on a phone puts the text back with a failure toast', async ({ page }) => {
  await refusedPosts(page, 'The group chat is closed for maintenance')
  await openChat(page)
  const text = unique('Phone refused note')

  await composer(page).fill(text)
  await send(page).tap()
  await expect(composer(page)).toHaveValue('', { timeout: SLOW_POST_MS / 2 })
  await expect(toasts(page).filter({ hasText: 'The group chat is closed for maintenance' })).toBeVisible()
  await expect(composer(page)).toHaveValue(text)
})
