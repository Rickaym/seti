import { historyRequests, openEaPage, scrollToOldest, seedLongChat, turnText } from './support/ea-history.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

const TURNS = 250

test.afterEach(async ({ request }) => {
  await request.delete('/api/ea/history')
})

test('on a phone a long EA chat opens on its newest page and scrolls back to the first turn', async ({
  page,
  request,
}) => {
  await seedLongChat(request, TURNS)
  const sent = historyRequests(page)
  const transcript = await openEaPage(page)

  await expect(transcript.getByText(turnText(TURNS - 1), { exact: true })).toBeVisible()
  expect(await transcript.locator('[data-message-id]').count()).toBeLessThanOrEqual(50)
  expect(sent).toEqual(['?limit=50'])
  await expectFitsPhone(page, 'EA chat on open')

  await scrollToOldest(transcript, turnText(0))
  await expect(transcript.locator('[data-message-id]')).toHaveCount(TURNS)
  await expectFitsPhone(page, 'EA chat scrolled back')
})
