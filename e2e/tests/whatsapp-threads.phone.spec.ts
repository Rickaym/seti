import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import {
  bridgeWebhook,
  expectWhatsappSwitches,
  seedChatFollower,
  stopFollowedChat,
} from './support/whatsapp-threads.js'

test('the WhatsApp reply switches fit a phone and turn on with a tap', async ({ page, request, baseURL }) => {
  const name = `Phone WhatsApp ${randomUUID().slice(0, 8)}`
  const webhook = await bridgeWebhook(request, baseURL ?? '', name)
  await expectWhatsappSwitches(page, name, true)
  await expectFitsPhone(page, 'WhatsApp webhook reply switches')
  await request.delete(`/api/channels/${webhook}`)
})

test('a followed WhatsApp chat stops with a tap on a phone', async ({ page }) => {
  const id = await seedChatFollower(`Phone chat follower ${randomUUID().slice(0, 8)}`, '491701110002')
  await stopFollowedChat(page, id, '491701110002', true)
  await expectFitsPhone(page, 'the Team tab after stopping a chat')
})
