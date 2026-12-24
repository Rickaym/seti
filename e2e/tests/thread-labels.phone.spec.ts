import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import {
  expectFollowsApart,
  expectNamedReply,
  expectTitledFollows,
  seedThreeFollows,
  seedTitledFollows,
} from './support/thread-labels.js'

test('two threads in one channel read apart on a phone', async ({ page }) => {
  const id = await seedThreeFollows(`Phone labels ${randomUUID().slice(0, 8)}`, 'C0E2ELABEL2')
  await expectFollowsApart(page, id, true)
  await expectFitsPhone(page, 'the Team tab with two threads in one channel')
})

test('followed threads read by their subject or chat name on a phone', async ({ page }) => {
  const follows = await seedTitledFollows(`Phone titles ${randomUUID().slice(0, 8)}`, '02')
  await expectTitledFollows(page, follows, true)
  await expectNamedReply(page, follows.id)
  await expectFitsPhone(page, 'the Team tab with titled follows')
})
