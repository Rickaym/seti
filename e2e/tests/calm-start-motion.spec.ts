import type { Page } from '@playwright/test'
import {
  agentIdOf,
  expectContinuous,
  heldPrompt,
  holdMessages,
  removeAgent,
  sampleFrames,
  slowStart,
} from './support/calm-start-motion.js'
import { expect, test, toasts } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, allowedHttpStatuses: [409], failureToasts: true })

const main = (page: Page) => page.getByRole('main')
const field = (page: Page) => main(page).getByLabel('Message')
const startPage = (page: Page) => main(page).locator('[data-start-page]')

/** Types the first message on a fresh start page and starts sampling frames. */
async function typeFirst(page: Page, prompt: string) {
  await page.goto('/#agents/new')
  await field(page).fill(prompt)
  await slowStart(page)
  return sampleFrames(page, prompt)
}

test('a first prompt turns the start page into the agent chat without a blank or a jump', async ({ page, request }) => {
  const prompt = heldPrompt('Tidy the release notes')
  const sampled = await typeFirst(page, prompt)
  await field(page).press('Enter')

  await expect(main(page).getByRole('heading', { name: /^Your move/ })).toHaveCount(0)
  await expect(main(page).getByRole('status').filter({ hasText: 'Setting up the agent' })).toBeVisible()
  await expect(field(page)).toBeFocused()
  await field(page).pressSequentially('and the changelog')

  await expect(page).toHaveURL(/#agents\/[\da-f-]{36}$/)
  const title = `Planned: ${prompt}`
  await expect(startPage(page)).toHaveCount(0)
  await expect(main(page).getByTestId('agent-header')).toContainText(title)
  const reply = main(page).getByRole('combobox', { name: 'Reply' })
  await expect(reply).toBeFocused()
  await expect(reply).toHaveValue('and the changelog')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText(title)).toBeVisible()

  const { frames, moves } = await sampled()
  expectContinuous(frames, title)
  expect(
    moves.some((keyframes) => keyframes.includes('translate')),
    'the box slides',
  ).toBe(true)
  await removeAgent(page, request)
})

test('the first message stays in view when the session is slow to start', async ({ page, request }) => {
  const prompt = heldPrompt('Slow session')
  const sampled = await typeFirst(page, prompt)
  const release = await holdMessages(page)
  await field(page).press('Enter')

  await expect(startPage(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(main(page).locator('[data-pending-send]')).toHaveText(prompt)
  await release()
  await expect(main(page).locator('[data-own-message]')).toHaveText(prompt)
  await expect(main(page).locator('[data-pending-send]')).toHaveCount(0)

  const { frames } = await sampled()
  expectContinuous(frames, `Planned: ${prompt}`)
  await removeAgent(page, request)
})

test('Back after a start opens a fresh start page', async ({ page, request }) => {
  await typeFirst(page, heldPrompt('Back to a fresh page'))
  await field(page).press('Enter')
  await expect(page).toHaveURL(/#agents\/[\da-f-]{36}$/)
  const id = agentIdOf(page)
  await expect(startPage(page)).toHaveCount(0)
  await page.goBack()
  await expect(main(page).getByRole('heading', { name: /^Your move/ })).toBeVisible()
  await expect(field(page)).toHaveValue('')
  await page.goto(`/#agents/${id}`)
  await removeAgent(page, request)
})

test('with reduced motion the start page swaps without moving anything', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const prompt = heldPrompt('Quietly please')
  const sampled = await typeFirst(page, prompt)
  await field(page).press('Enter')
  await expect(page).toHaveURL(/#agents\/[\da-f-]{36}$/)
  await expect(startPage(page)).toHaveCount(0)
  await expect(main(page).getByTestId('agent-header')).toContainText(`Planned: ${prompt}`)

  const { frames, moves } = await sampled()
  expectContinuous(frames, `Planned: ${prompt}`)
  expect(moves.length, 'fades still run').toBeGreaterThan(0)
  expect(moves.filter((keyframes) => keyframes.includes('translate') || keyframes.includes('inset'))).toEqual([])
  await removeAgent(page, request)
})

test('a failed start puts the message back in the box where it started', async ({ page }) => {
  await page.clock.install()
  await page.goto('/#agents/new')
  const greeting = main(page).getByRole('heading', { name: /^Your move/ })
  const startTop = Math.round((await main(page).getByTestId('message-box').boundingBox())?.y ?? 0)
  await page.route('**/api/tasks/start', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800))
    await route.fulfill({ status: 409, json: { error: { detail: 'Held by the test' } } })
  })
  await field(page).fill('This start fails')
  await field(page).press('Enter')
  await expect(greeting).toHaveCount(0)
  await expect(main(page).getByText('This start fails', { exact: true })).toBeVisible()

  await expect(greeting).toBeVisible()
  await expect(field(page)).toHaveValue('This start fails')
  await expect(page).toHaveURL(/#agents\/new$/)
  await expect
    .poll(async () => Math.round((await main(page).getByTestId('message-box').boundingBox())?.y ?? 0))
    .toBe(startTop)
  const failure = toasts(page).filter({ hasText: 'Held by the test' })
  await expect(failure).toHaveAttribute('data-notice-tone', 'failure')
  await page.clock.fastForward(10_000)
  await expect(failure).toBeVisible()
})
