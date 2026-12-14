import type { Locator, Page } from '@playwright/test'
import { CALM_CHAT, messageBox, seedCalmChat } from './support/calm-chat.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectStopped, heldAgent } from './support/queued-stop.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })
const box = (page: Page) => messageBox(page).getByTestId('message-box')

async function expectInside(inner: Locator, outer: Locator): Promise<void> {
  const a = await inner.boundingBox()
  const b = await outer.boundingBox()
  expect(a !== null && b !== null).toBe(true)
  if (a !== null && b !== null) {
    expect(a.x).toBeGreaterThanOrEqual(b.x)
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + b.width + 0.5)
  }
}

test('the message box on a phone keeps every control inside it and big enough to tap', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm phone box'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(CALM_CHAT.outro)).toBeVisible()
  const composer = messageBox(page)
  const controls = [
    composer.getByRole('button', { name: 'Attach' }),
    composer.getByRole('button', { name: 'Model: Default model' }),
    composer.getByRole('button', { name: 'Mode: Ask first' }),
    composer.getByRole('button', { name: 'Send', exact: true }),
  ]
  for (const control of controls) {
    await expect(control).toBeVisible()
    await expectTouchTarget(control)
    await expectInside(control, box(page))
  }
  await composer.getByRole('button', { name: 'Mode: Ask first' }).tap()
  await expect(page.getByRole('dialog', { name: 'Mode' }).getByRole('switch', { name: 'Bypass' })).toBeVisible()
})

test('Stop in the message box on a phone stops the turn', async ({ page }) => {
  await heldAgent(page, 'Calm phone stop')
  const stop = messageBox(page).getByRole('button', { name: 'Stop the agent' })
  await expectTouchTarget(stop)
  await expectInside(stop, box(page))
  await stop.tap()
  await expectStopped(page)
})

test('your message on a phone is set in the same size as the reply', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm phone type'))
  await page.goto(`/#agents/${id}`)
  const outro = transcript(page).locator('p').filter({ hasText: CALM_CHAT.outro })
  await expect(outro).toBeVisible()
  const size = await outro.evaluate((node) => getComputedStyle(node).fontSize)
  await expect(transcript(page).locator('[data-own-message] [data-find-text]').first()).toHaveCSS('font-size', size)
})

test('the message box on a phone laps the transcript', async ({ page }) => {
  const id = await seedCalmChat(unique('Calm lap phone'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).locator('p').filter({ hasText: CALM_CHAT.outro })).toBeVisible()
  const pane = await transcript(page).boundingBox()
  const top = await box(page).boundingBox()
  if (pane === null || top === null) {
    throw new Error('the chat is not laid out')
  }
  expect(pane.y + pane.height).toBeGreaterThan(top.y + 12)
  expect(pane.y + pane.height).toBeLessThan(top.y + top.height)
})
