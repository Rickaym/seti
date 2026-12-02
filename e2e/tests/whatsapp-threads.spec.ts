import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import {
  bridgeWebhook,
  expectWhatsappSwitches,
  seedChatFollower,
  stopFollowedChat,
} from './support/whatsapp-threads.js'

test('a WhatsApp bridge webhook shows Groups and Chats off, then on', async ({ page, request, baseURL }) => {
  const name = `E2E WhatsApp ${randomUUID().slice(0, 8)}`
  const webhook = await bridgeWebhook(request, baseURL ?? '', name)
  await expectWhatsappSwitches(page, name, false)
  await request.delete(`/api/channels/${webhook}`)
})

test('the Team tab lists a followed WhatsApp chat by number and stops it', async ({ page }) => {
  const id = await seedChatFollower(`E2E chat follower ${randomUUID().slice(0, 8)}`, '491701110001')
  await stopFollowedChat(page, id, '491701110001', false)
})
