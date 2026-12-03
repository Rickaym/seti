import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { addKeptChannel, expectNoAgentDefault, keepRow, openFollower } from './support/follows-kept.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('follows are kept and added with taps on a phone, with no agent-wide lifetime', async ({ page }) => {
  await openFollower(page, `Phone keeper ${randomUUID().slice(0, 8)}`, 'C0E2EKEEP02')
  await keepRow(page, true)
  await expectFitsPhone(page, 'a kept thread row')
  await expectNoAgentDefault(page)
  await addKeptChannel(page, 'C0E2EKEPTA2', true)
  await expectFitsPhone(page, 'the Team tab with a kept channel')
})
