import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the Dreams log fits a phone, from Dream now to a folded night', async ({ page, request }) => {
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await openDreams(page)
  await expect(page.getByRole('region', { name: 'Results' })).toContainText('Freed')
  await expectTouchTarget(page.getByRole('button', { name: 'Dream now' }))
  await expectFitsPhone(page, 'the Dreams log')
  const summary = page.getByRole('region', { name: 'Nights' }).locator('summary').first()
  await expectTouchTarget(summary)
  await summary.tap()
  await expect(page.getByRole('region', { name: 'Nights' }).getByRole('list').first()).toBeHidden()
})
