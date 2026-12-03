import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { addKeptChannel, expectNoAgentDefault, keepRow, openFollower } from './support/follows-kept.js'

test('a followed thread is kept from its row and a channel is added, with no agent-wide lifetime', async ({ page }) => {
  await openFollower(page, `E2E keeper ${randomUUID().slice(0, 8)}`, 'C0E2EKEEP01')
  await keepRow(page, false)
  await expectNoAgentDefault(page)
  await addKeptChannel(page, 'C0E2EKEPTA1', false)
})
