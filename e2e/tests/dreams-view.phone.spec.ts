import { dreamNow, dreamt, dreamWrittenPhone, idleAgent, openDreams } from './support/dreams.js'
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

test('Clean notes fits a phone, from its consequence to the cleaned agent', async ({ page }) => {
  const title = await dreamWrittenPhone()
  await openDreams(page)
  const notes = page.getByRole('region', { name: 'Notes' })
  const clean = notes.getByRole('button', { name: 'Clean notes' })
  await expectTouchTarget(clean)
  await expectFitsPhone(page, 'the Dreams log with Clean notes')
  await clean.tap()
  const row = notes.getByRole('list', { name: 'Cleaned notes' }).getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText('removed 2 sensitive lines dreams wrote')
  await expectFitsPhone(page, 'the cleaned notes')
})
