import { agentHeader, openLinkedPrs, prChip } from './support/calm-header.js'
import { expect, test } from './support/fixtures.js'
import { expectHint } from './support/hint.js'
import { GONE, LATE, mockLateStatus, seedIdleAgent } from './support/pr-lazy.js'

test.use({ allowedHttpStatuses: [503] })

test('a chip says its status is loading, and shows it once GitHub answered later', async ({ page }) => {
  const lookups = await mockLateStatus(page, 2)
  const id = await seedIdleAgent('E2E late status', [LATE, GONE])
  await page.goto(`/#agents/${id}`)
  const chip = prChip(agentHeader(page))
  await expect(chip).toBeVisible()
  await expect(chip).not.toHaveAttribute('data-pr-state')

  const list = await openLinkedPrs(page)
  const late = list.getByRole('listitem', { name: 'Pull request late#4' })
  const gone = list.getByRole('listitem', { name: 'Pull request late#5' })
  await expect(late).toContainText('Loading status')
  await expect(gone).toContainText('No status from GitHub')
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()

  await expect(chip).toHaveAccessibleName('Pull request late #4, passing', { timeout: 15_000 })
  await expectHint(page, chip, /: Arrives late$/)
  expect(lookups.count).toBe(3)
  await openLinkedPrs(page)
  await expect(late).toContainText('Arrives late')
  await expect(late).toContainText('CI pass')
  await page.request.delete(`/api/tasks/${id}`)
})

test('a status lookup that fails is asked again instead of leaving the chip without one', async ({ page }) => {
  await mockLateStatus(page, 0)
  let calls = 0
  await page.route(/\/api\/prs\/lookup$/, async (route) => {
    calls += 1
    await (calls === 1
      ? route.fulfill({ status: 503, json: { error: { message: 'Seti is restarting' } } })
      : route.fallback())
  })
  const id = await seedIdleAgent('E2E failed lookup', [LATE])
  await page.goto(`/#agents/${id}`)
  const chip = prChip(agentHeader(page))
  await expect(chip).toHaveAccessibleName(/^Pull request late #4/)
  await expect(chip).toHaveAttribute('data-pr-state', 'passing', { timeout: 15_000 })
  await expectHint(page, chip, /: Arrives late$/)
  expect(calls).toBeGreaterThan(1)
  await page.request.delete(`/api/tasks/${id}`)
})
