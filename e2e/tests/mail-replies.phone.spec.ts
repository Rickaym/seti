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

test('the Mail replies read state fits a phone', async ({ page }) => {
  await expectMailReadState(page)
  await expectFitsPhone(page, 'Mail replies with a failed read')
})

test('a Gmail thread Seti could not read says so on a phone', async ({ page }) => {
  const id = await seedMailFollower(`Phone unread follower ${randomUUID().slice(0, 8)}`, '18c2f0a1e2e00004')
  await expectUnreadFollow(page, id, true)
  await expectFitsPhone(page, 'the Team tab with a Gmail thread not read')
})

test('the threaded replies line and its Check fit a phone', async ({ page }) => {
  await expectThreadedStates(page, true)
  await expectFitsPhone(page, 'Mail replies with threaded replies ready')
})

test('Check on a phone says the host has not signed in to Gmail', async ({ page }) => {
  await expectThreadedCheckWithoutSignIn(page, true)
  await expectFitsPhone(page, 'Mail replies with threaded replies not ready')
})
