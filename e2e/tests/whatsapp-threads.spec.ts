import { randomUUID } from 'node:crypto'
import { test } from './support/fixtures.js'
import {
  bridgeWebhook,
  expectChatsNeeded,
  expectWhatsappSwitches,
  keepFollowedGroup,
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

test('a followed WhatsApp chat says its replies need Chats on until a webhook has it on', async ({
  page,
  request,
  baseURL,
}) => {
  const name = `E2E chats ${randomUUID().slice(0, 8)}`
  await expectChatsNeeded(page, request, { baseURL: baseURL ?? '', name, number: '491701110003', tap: false })
})

test('a WhatsApp group the agent wrote in takes replies until the user keeps it, then all messages', async ({
  page,
}) => {
  await keepFollowedGroup(page, '12036300000000000011@g.us', false)
})
