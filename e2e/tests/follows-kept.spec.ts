import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { addKeptChannel, keepRow, openFollower, setOwnDefault } from './support/follows-kept.js'

test('a followed thread is kept from its row, the agent default changes, and a channel is added', async ({ page }) => {
  const id = await openFollower(page, `E2E keeper ${randomUUID().slice(0, 8)}`, 'C0E2EKEEP01')
  await keepRow(page, false)
  await setOwnDefault(page, id, false)
  await addKeptChannel(page, 'C0E2EKEPTA1', false)
})
