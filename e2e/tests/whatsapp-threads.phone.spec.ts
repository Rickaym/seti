import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import {
  bridgeWebhook,
  expectChatsNeeded,
  expectWhatsappSwitches,
  keepFollowedGroup,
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

test('a followed WhatsApp chat says on a phone that its replies need Chats on', async ({ page, request, baseURL }) => {
  const name = `Phone chats ${randomUUID().slice(0, 8)}`
  await expectChatsNeeded(page, request, { baseURL: baseURL ?? '', name, number: '491701110004', tap: true })
})

test('a WhatsApp group kept with a tap on a phone takes all messages', async ({ page }) => {
  await keepFollowedGroup(page, '12036300000000000012@g.us', true)
})
