import type { Page } from '@playwright/test'
import {
  expectContinuous,
  heldPrompt,
  holdMessages,
  removeAgent,
  sampleFrames,
  slowStart,
} from './support/calm-start-motion.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')

test('a phone turns the start page into the agent chat in place, the field kept focused', async ({ page, request }) => {
  const prompt = heldPrompt('Phone start')
  await page.goto('/#agents/new')
  const field = main(page).getByLabel('Message')
  await field.fill(prompt)
  await slowStart(page)
  const sampled = await sampleFrames(page, prompt)
  await main(page).getByRole('button', { name: 'Start agent' }).tap()

  await expect(main(page).getByRole('status').filter({ hasText: 'Setting up the agent' })).toBeVisible()
  await expect(field).toBeFocused()
  await expectFitsPhone(page, 'the start page while the agent is set up')

  await expect(page).toHaveURL(/#agents\/[\da-f-]{36}$/)
  const title = `Planned: ${prompt}`
  await expect(main(page).locator('[data-start-page]')).toHaveCount(0)
  await expect(main(page).getByTestId('agent-header')).toContainText(title)
  await expect(main(page).getByRole('combobox', { name: 'Reply' })).toBeFocused()

  const { frames, moves } = await sampled()
  expectContinuous(frames, title)
  expect(
    moves.some((keyframes) => keyframes.includes('translate')),
    'the box slides',
  ).toBe(true)
  await removeAgent(page, request)
})

test('a phone keeps the first message in view when the session is slow to start', async ({ page, request }) => {
  const prompt = heldPrompt('Phone slow session')
  await page.goto('/#agents/new')
  await main(page).getByLabel('Message').fill(prompt)
  const release = await holdMessages(page)
  const sampled = await sampleFrames(page, prompt)
  await main(page).getByRole('button', { name: 'Start agent' }).tap()

  await expect(main(page).locator('[data-start-page]')).toHaveCount(0, { timeout: 15_000 })
  await expect(main(page).locator('[data-pending-send]')).toHaveText(prompt)
  await expect(main(page).getByRole('status').filter({ hasText: 'Starting its session' })).toBeVisible()
  await expectFitsPhone(page, 'the agent before its first message is stored')
  await release()
  await expect(main(page).locator('[data-own-message]')).toHaveText(prompt)
  await expect(main(page).locator('[data-pending-send]')).toHaveCount(0)

  const { frames } = await sampled()
  expectContinuous(frames, `Planned: ${prompt}`)
  await removeAgent(page, request)
})
