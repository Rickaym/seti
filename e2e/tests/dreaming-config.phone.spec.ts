import { newestNight, subscribers, unusedSubscription } from './support/dream-config.js'
import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("a dream's unsubscribe and its Undo in the log fit a phone", async ({ page, request }) => {
  const id = await idleAgent(request)
  const { name, channel } = await unusedSubscription(request, id)
  await dreamNow(request)
  await dreamt(request, id)
  await openDreams(page)
  const undo = newestNight(page).getByRole('button', { name: `Undo unsubscribe from ${name}` })
  await undo.scrollIntoViewIfNeeded()
  await expectTouchTarget(undo)
  await expectFitsPhone(page, "the dream log with a dream's unsubscribe")
  await undo.tap()
  await expect(newestNight(page)).toContainText(`${name}: Undone`)
  expect(await subscribers(request, channel)).toEqual([id])
  await request.delete(`/api/channels/${channel}`)
})
