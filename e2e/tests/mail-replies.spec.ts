import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { expectMailRepliesSwitch, seedMailFollower, stopFollowedMail } from './support/mail-replies.js'

test('Mail replies starts off on the Channels page and turns on and off', async ({ page }) => {
  await expectMailRepliesSwitch(page, false)
})

test('the Team tab lists a followed Gmail thread and stops it', async ({ page }) => {
  const id = await seedMailFollower(`E2E mail follower ${randomUUID().slice(0, 8)}`, '18c2f0a1e2e00001')
  await stopFollowedMail(page, id, false)
})
