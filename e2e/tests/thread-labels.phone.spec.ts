import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { expectFollowsApart, seedThreeFollows } from './support/thread-labels.js'

test('two threads in one channel read apart on a phone', async ({ page }) => {
  const id = await seedThreeFollows(`Phone labels ${randomUUID().slice(0, 8)}`, 'C0E2ELABEL2')
  await expectFollowsApart(page, id, true)
  await expectFitsPhone(page, 'the Team tab with two threads in one channel')
})
