import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { expectMailRepliesSwitch, seedMailFollower, stopFollowedMail } from './support/mail-replies.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('the Mail replies switch fits a phone and turns with a tap', async ({ page }) => {
  await expectMailRepliesSwitch(page, true)
  await expectFitsPhone(page, 'Mail replies switch')
})

test('a followed Gmail thread stops with a tap on a phone', async ({ page }) => {
  const id = await seedMailFollower(`Phone mail follower ${randomUUID().slice(0, 8)}`, '18c2f0a1e2e00002')
  await stopFollowedMail(page, id, true)
  await expectFitsPhone(page, 'the Team tab after stopping a Gmail thread')
})
