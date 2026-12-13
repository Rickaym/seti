import type { Page } from '@playwright/test'
import { expect, test, unique } from './support/fixtures.js'
import { ask, reply, REPLIES, seedAsks, seedOwnMessages } from './support/own-messages.js'
import { overlaps } from './support/own-nav-request.js'
import { expectTouchTarget } from './support/phone-layout.js'

const transcript = (page: Page) => page.getByRole('region', { name: 'Transcript' })
const own = (page: Page, turn: number) =>
  transcript(page)
    .locator('[data-own-message]')
    .filter({ hasText: ask(turn) })

test('taps back through your own messages with full-size targets', async ({ page }) => {
  const id = await seedOwnMessages(unique('Phone own steps'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(reply(4, REPLIES[3]))).toBeInViewport()
  const nav = page.getByTestId('own-message-nav')
  const back = nav.getByRole('button', { name: 'Previous message of yours' })
  const forward = nav.getByRole('button', { name: 'Next message of yours' })
  for (const button of [back, forward]) {
    await expectTouchTarget(button, 'message step', 'both')
  }

  await back.tap()
  await expect(own(page, 4)).toHaveAttribute('data-own-flash', '')
  await expect(own(page, 4)).toBeInViewport()
  await back.tap()
  await expect(own(page, 3)).toHaveAttribute('data-own-flash', '')
  await expect(own(page, 3)).toBeInViewport()
  await forward.tap()
  await expect(own(page, 4)).toHaveAttribute('data-own-flash', '')
  await expect(own(page, 4)).toBeInViewport()
})

test('at the newest message the transcript ends clear of your message steps', async ({ page }) => {
  const id = await seedOwnMessages(unique('Phone own clear'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(reply(4, REPLIES[3]))).toBeInViewport()
  const nav = page.getByTestId('own-message-nav')
  await expect(nav).toBeVisible()
  await transcript(page).evaluate((el) => {
    el.scrollTo(0, el.scrollHeight)
  })
  const steps = await nav.boundingBox()
  for (let step = REPLIES[3] - 5; step <= REPLIES[3]; step++) {
    const line = transcript(page).getByText(reply(4, step), { exact: true })
    await expect(line).toBeInViewport()
    expect(overlaps(await line.boundingBox(), steps), `${reply(4, step)} sits under the steps`).toBe(false)
  }
})

test('taps back to your messages far outside the loaded rows', async ({ page }) => {
  test.setTimeout(60_000)
  const id = await seedAsks(unique('Phone own far'), [700, 300])
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(reply(2, 300))).toBeInViewport()
  await expect(transcript(page).locator('[data-own-message]')).toHaveCount(0)
  const back = page.getByTestId('own-message-nav').getByRole('button', { name: 'Previous message of yours' })

  await back.tap()
  await expect(own(page, 2)).toHaveAttribute('data-own-flash', '')
  await expect(own(page, 2)).toBeInViewport()
  await back.tap()
  await expect(own(page, 1)).toHaveAttribute('data-own-flash', '')
  await expect(own(page, 1)).toBeInViewport()
  await expect(back).toBeDisabled()
})
