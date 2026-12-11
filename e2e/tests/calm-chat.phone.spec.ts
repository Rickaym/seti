import type { Locator, Page } from '@playwright/test'
import { CALM_CHAT, messageBox, seedCalmChat } from './support/calm-chat.js'
import { startCalm } from './support/calm-layout.js'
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

test('with the Calm layout off the phone keeps its reply box without model or mode', async ({ page }) => {
  const id = await seedCalmChat(unique('Classic phone chat'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(CALM_CHAT.outro)).toBeVisible()
  await expect(messageBox(page).getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await expect(messageBox(page).getByRole('button', { name: /^Model: / })).toHaveCount(0)
  await expect(messageBox(page).getByRole('button', { name: /^Mode: / })).toHaveCount(0)
})

test('the Calm box on a phone keeps every control inside it and big enough to tap', async ({ page }) => {
  await startCalm(page)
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

test('Stop in the Calm box on a phone stops the turn', async ({ page }) => {
  await startCalm(page)
  await heldAgent(page, 'Calm phone stop')
  const stop = messageBox(page).getByRole('button', { name: 'Stop the agent' })
  await expectTouchTarget(stop)
  await expectInside(stop, box(page))
  await stop.tap()
  await expectStopped(page)
})
