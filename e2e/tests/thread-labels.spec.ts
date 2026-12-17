import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { expectFollowsApart, seedThreeFollows } from './support/thread-labels.js'

test('two threads in one channel read apart from each other and from the channel', async ({ page }) => {
  const id = await seedThreeFollows(`E2E labels ${randomUUID().slice(0, 8)}`, 'C0E2ELABEL1')
  await expectFollowsApart(page, id, false)
})
