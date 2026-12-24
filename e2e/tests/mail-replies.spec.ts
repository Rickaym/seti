import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import {
  expectMailReadState,
  expectMailRepliesSwitch,
  expectThreadedCheckWithoutSignIn,
  expectThreadedStates,
  expectUnreadFollow,
  seedMailFollower,
  stopFollowedMail,
} from './support/mail-replies.js'

test('Mail replies starts off on the Channels page and turns on and off', async ({ page }) => {
  await expectMailRepliesSwitch(page, false)
})

test('the Team tab lists a followed Gmail thread and stops it', async ({ page }) => {
  const id = await seedMailFollower(`E2E mail follower ${randomUUID().slice(0, 8)}`, '18c2f0a1e2e00001')
  await stopFollowedMail(page, id, false)
})

test('Mail replies says when Seti last read, that it stopped checking, and why a read failed', async ({ page }) => {
  await expectMailReadState(page)
})

test('a followed Gmail thread Seti could not read says so on its row', async ({ page }) => {
  const id = await seedMailFollower(`E2E unread follower ${randomUUID().slice(0, 8)}`, '18c2f0a1e2e00003')
  await expectUnreadFollow(page, id, false)
})

test('the Gmail row says whether threaded replies are ready and checks on demand', async ({ page }) => {
  await expectThreadedStates(page, false)
})

test('Check without a Gmail sign-in says so and calls no one', async ({ page }) => {
  await expectThreadedCheckWithoutSignIn(page, false)
})
