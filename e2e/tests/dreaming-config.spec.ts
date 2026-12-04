import { newestNight, subscribers, unusedSubscription } from './support/dream-config.js'
import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a dream unsubscribes an unused channel, the log keeps its Undo, and Undo puts it back', async ({
  page,
  request,
}) => {
  const id = await idleAgent(request)
  const { name, channel } = await unusedSubscription(request, id)
  await dreamNow(request)
  await dreamt(request, id)
  expect(await subscribers(request, channel)).toEqual([])

  await openDreams(page)
  await expect(page.getByRole('region', { name: 'Results' })).toContainText('subscriptions removed')
  await newestNight(page)
    .getByRole('button', { name: `Undo unsubscribe from ${name}` })
    .click()
  await expect(newestNight(page)).toContainText(`${name}: Undone`)
  expect(await subscribers(request, channel)).toEqual([id])
  await request.delete(`/api/channels/${channel}`)
})
