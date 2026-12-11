import type { Page } from '@playwright/test'
import { expectContinuous, heldPrompt, removeAgent, sampleFrames, slowStart } from './support/calm-start-motion.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, layout: 'calm' })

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
