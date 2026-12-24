import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import {
  expectFollowsApart,
  expectNamedReply,
  expectTitledFollows,
  seedThreeFollows,
  seedTitledFollows,
} from './support/thread-labels.js'

test('two threads in one channel read apart from each other and from the channel', async ({ page }) => {
  const id = await seedThreeFollows(`E2E labels ${randomUUID().slice(0, 8)}`, 'C0E2ELABEL1')
  await expectFollowsApart(page, id, false)
})

test('a followed Gmail thread reads by its subject and a WhatsApp chat by its name', async ({ page }) => {
  const follows = await seedTitledFollows(`E2E titles ${randomUUID().slice(0, 8)}`, '01')
  await expectTitledFollows(page, follows, false)
  await expectNamedReply(page, follows.id)
})
