import { dreamNow, dreamt, idleAgent } from './support/dreams.js'
import { DREAM_SUMMARY } from './support/fake-dream.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the Dreams view fits a phone, from Dream now to the night switcher', async ({ page, request }) => {
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await page.goto('/#dreaming.dreams')
  await expect(page.getByRole('region', { name: 'Agents' })).toContainText(DREAM_SUMMARY)
  await expectTouchTarget(page.getByRole('button', { name: 'Dream now' }))
  await expectFitsPhone(page, 'the Dreams view')
  const before = page.getByRole('button', { name: 'Night before' })
  await expectTouchTarget(before)
  await before.tap()
  await expect(page.getByText('No dreams this night.')).toBeVisible()
  await page.getByRole('button', { name: 'Night after' }).tap()
  await expect(page.getByRole('region', { name: 'Agents' })).toContainText(DREAM_SUMMARY)
})
