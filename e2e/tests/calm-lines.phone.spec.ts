import type { Page } from '@playwright/test'
import { CALM_CHAT, seedCalmChat } from './support/calm-chat.js'
import { startCalm } from './support/calm-layout.js'
import { CALM_NOTICES, seedCalmNotices } from './support/calm-notices.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

test('with the Calm layout off the phone keeps the ruled tool group', async ({ page }) => {
  const id = await seedCalmChat(unique('Classic phone lines'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByTestId('tool-group').first()).toHaveCSS('border-left-width', '2px')
})

test('Calm tool lines on a phone open with a tap and their diff fits the screen', async ({ page }) => {
  await startCalm(page)
  const id = await seedCalmChat(unique('Calm phone lines'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(CALM_CHAT.outro)).toBeVisible()
  const toggle = transcript(page).getByTestId('tool-group').first().getByRole('button').first()
  await expectTouchTarget(toggle)
  await toggle.tap()
  const edit = transcript(page).locator('details').filter({ hasText: 'Edited src/routes/orders.ts' })
  await expectTouchTarget(edit.locator('summary'))
  await edit.locator('summary').tap()
  await expect(edit.getByTestId('edit-diff')).toBeVisible()
  await expectFitsPhone(page, 'the Calm diff')
})

test('Calm notices on a phone keep their actions reachable', async ({ page }) => {
  await startCalm(page)
  const id = await seedCalmNotices(unique('Calm phone notices'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(CALM_NOTICES.reply)).toBeVisible()
  await expectTouchTarget(transcript(page).getByRole('button', { name: 'Allow host' }))
  await expectTouchTarget(page.getByRole('region', { name: 'Turn failed' }).getByRole('button', { name: 'Retry turn' }))
  await expect(transcript(page).getByTestId('subtask-card')).toContainText(CALM_NOTICES.subagent)
  await expectFitsPhone(page, 'the Calm notices')
})
