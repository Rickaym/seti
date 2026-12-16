import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { expect, test, unique } from './support/fixtures.js'
import { frictionCard, seedFriction, SEND_FIX } from './support/friction.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('Friction fits a phone, from an agent card to the record it opens', async ({ page, request }) => {
  const dreamer = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, dreamer)
  const title = unique('Friction')
  const id = await seedFriction(request, title)
  await openDreams(page)
  const card = await frictionCard(page, title)
  const summary = card.locator('summary').first()
  await expectTouchTarget(summary)
  await summary.tap()
  const row = card.getByRole('listitem').filter({ hasText: SEND_FIX })
  await expect(row).toContainText('Repeats')
  await expectTouchTarget(row.locator('summary'))
  await row.locator('summary').tap()
  const record = row.getByRole('button', { name: /^Open the record of / }).first()
  await expectTouchTarget(record)
  await expectFitsPhone(page, 'the Friction section')
  await record.tap()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
})
