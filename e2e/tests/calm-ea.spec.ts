import type { Page } from '@playwright/test'
import { feedTheCall, openReadyEa } from './support/calm-ea.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { eaItem, startLayout } from './support/frame.js'

test.use({ permissions: ['microphone'] })

const main = (page: Page) => page.getByRole('main')
const card = (page: Page) => main(page).getByRole('region', { name: 'Live call' })

test.beforeEach(async ({ request }) => {
  expect((await request.delete('/api/ea/history')).ok()).toBe(true)
})

test('with the Calm layout off the EA page keeps Call under the message box and a square call card', async ({
  page,
}) => {
  await openReadyEa(page)
  await expect(main(page).getByRole('heading', { name: 'EA', level: 1 })).toHaveClass(/sr-only/)
  await expect(main(page).getByTestId('message-box')).toHaveCount(0)
  await main(page).getByRole('button', { name: 'Call', exact: true }).click()
  await expect(card(page).getByTestId('ea-call-status')).toHaveText('Listening')
  await expect(card(page)).toHaveCSS('border-top-left-radius', '0px')
  await expect(eaItem(page).getByTestId('ea-light')).toHaveCSS('border-top-left-radius', '0px')
})

test('the Calm EA page heads its column with Watch, Settings and Call, and types in the chat box', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await openReadyEa(page)
  const header = main(page).getByRole('heading', { name: 'EA', level: 1 })
  await expect(header).toBeVisible()
  await expect(header).not.toHaveClass(/sr-only/)
  await expect(main(page).getByRole('button', { name: 'Watch: scheduled and watched' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'EA settings' })).toContainText('Settings')
  const call = main(page).getByRole('button', { name: 'Call', exact: true })
  await expect(call).toHaveCSS('background-color', await tokenColour(page, '--primary'))
  await expect(call).not.toHaveCSS('background-color', await tokenColour(page, '--attention'))
  const box = main(page).getByTestId('message-box')
  await expect(box).toHaveCSS('border-top-left-radius', '22px')
  await expect(box.getByRole('combobox', { name: 'Message the EA' })).toHaveAttribute('placeholder', 'Ask the EA')
  await expect(box.getByRole('button', { name: 'Send' })).toBeDisabled()
})

test('a Calm call keeps its card above the box with round neutral light and a red Hang up', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await openReadyEa(page)
  const call = main(page).getByRole('button', { name: 'Call', exact: true })
  await call.click()
  await expect(card(page).getByTestId('ea-call-status')).toHaveText('Listening')
  await expect(call).toHaveCount(0)
  await expect(card(page)).toHaveCSS('border-top-left-radius', '16px')
  const light = card(page).locator('span[aria-hidden="true"]').first()
  await expect(light).toHaveCSS('background-color', await tokenColour(page, '--foreground'))
  await expect(light).not.toHaveCSS('border-top-left-radius', '0px')
  const hangUp = card(page).getByRole('button', { name: 'Hang up' })
  await expect(hangUp).toHaveCSS('background-color', await tokenColour(page, '--destructive'))
  await feedTheCall(page)
  const live = card(page).getByRole('list', { name: 'Live' })
  await expect(live.locator('[data-kind="user"]')).toContainText('Is anything blocked on me?')
  await expect(live.locator('[data-kind="action"]')).toContainText('list_agents')
  const cardBox = await card(page).boundingBox()
  const messageBox = await main(page).getByTestId('message-box').boundingBox()
  expect(cardBox !== null && messageBox !== null && cardBox.y + cardBox.height <= messageBox.y).toBe(true)
  await card(page).getByRole('button', { name: 'Mute', exact: true }).click()
  await expect(card(page).getByTestId('ea-call-status')).toHaveText('Mic muted')
  await hangUp.click()
  await expect(card(page)).toHaveCount(0)
  await expect(call).toBeVisible()
})

test('away from the EA page a Calm call is the sky bar item, whose controls open below the bar', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await openReadyEa(page)
  await main(page).getByRole('button', { name: 'Call', exact: true }).click()
  await expect(card(page)).toBeVisible()
  await page.goto('/#home')
  const item = eaItem(page)
  await expect(item.getByTestId('ea-bar-status')).toHaveText('Listening')
  await expect(item.getByTestId('ea-light')).toHaveCSS('background-color', await tokenColour(page, '--foreground'))
  await expect(item.getByTestId('ea-bar')).toHaveCSS('border-top-left-radius', '10px')
  await item.getByRole('button', { name: 'EA call controls' }).click()
  const details = page.getByRole('region', { name: 'EA call' })
  await expect(details).toBeVisible()
  const bar = await page.getByRole('banner').boundingBox()
  const opened = await details.boundingBox()
  expect(bar !== null && opened !== null && opened.y >= bar.y + bar.height - 1).toBe(true)
  expect(opened !== null && opened.x + opened.width <= (page.viewportSize()?.width ?? 0)).toBe(true)
  await item.getByRole('button', { name: 'Hang up the EA call' }).click()
  await expect(item.getByTestId('ea-bar')).toHaveCount(0)
})
