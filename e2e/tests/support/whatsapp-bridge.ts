import { randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import type { WebhookChannelInfo } from '@seti/shared'
import { expect } from './fixtures.js'
import { expectFitsPhone } from './phone-layout.js'
import { channelNamed, openPicker, removeChannel, type SenderFlow } from './webhook-senders.js'

const BRIDGE_TOKEN = ['bridge', 'token', 'for', 'e2e'].join('-')

/** One message as the WhatsApp MCP bridge forwards it, with its token header. */
async function bridgePost(
  request: APIRequestContext,
  channel: WebhookChannelInfo,
  message: object,
  token = BRIDGE_TOKEN,
) {
  return request.post(channel.path, {
    headers: { 'content-type': 'application/json', 'x-bridge-token': token },
    data: JSON.stringify({
      sender: '15550100001',
      senderName: 'Ada',
      chatJID: '15550100001@s.whatsapp.net',
      isFromMe: false,
      messageId: randomUUID(),
      ...message,
    }),
  })
}

/** Picks the WhatsApp bridge sender, then pastes the bridge's token beside the URL and steps. */
async function createBridgeWebhook(flow: SenderFlow, name: string): Promise<WebhookChannelInfo> {
  const { page, press, phone, request } = flow
  const picker = await openPicker(flow)
  const senders = picker.getByRole('list', { name: 'Senders' })
  await picker.getByRole('textbox', { name: 'Search senders', exact: true }).fill('whatsapp')
  await expect(senders.getByRole('button')).toHaveText([/WhatsApp bridge/])
  await press(senders.getByRole('button', { name: 'WhatsApp bridge', exact: true }))

  const form = page.getByRole('dialog', { name: 'New WhatsApp bridge webhook' })
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill(name)
  await press(form.getByRole('button', { name: 'Create', exact: true }))

  const made = page.getByRole('dialog', { name })
  await expect(made.getByTestId('webhook-url')).toContainText('/hooks/')
  const steps = made.getByRole('list', { name: 'Setup steps' }).getByRole('listitem')
  await expect(steps).toHaveCount(5)
  await expect(steps.nth(1)).toContainText('WHATSAPP_BRIDGE_TOKEN')
  await expect(steps.nth(2)).toContainText('WEBHOOK_URL')
  await expect(steps.nth(4)).toContainText('trusted network')
  if (phone) {
    await expectFitsPhone(page, 'the new WhatsApp bridge webhook with its steps')
  }
  await made.getByLabel('Bridge token').fill(BRIDGE_TOKEN)
  await press(made.getByRole('button', { name: 'Save', exact: true }))
  await expect(made).toContainText('WhatsApp bridge issued the secret, so Seti does not show it.')
  await expect(made).not.toContainText(BRIDGE_TOKEN)
  await press(made.getByRole('button', { name: 'Done', exact: true }))

  const channel = await channelNamed(request, name)
  expect(channel).toMatchObject({ preset: 'whatsapp-bridge.whatsapp', secret_pending: null })
  return channel
}

/**
 * A WhatsApp bridge webhook takes a message the bridge forwards with its token as one event,
 * leaves out the user's own message, and logs a wrong token as refused.
 */
export async function bridgeMessageReachesTheCard(flow: SenderFlow): Promise<void> {
  const { page, press, request, phone } = flow
  const name = `WhatsApp ${randomUUID().slice(0, 8)}`
  try {
    const channel = await createBridgeWebhook(flow, name)
    const forged = await bridgePost(request, channel, { content: 'Forged' }, 'not-the-bridge-token')
    expect(forged.status()).toBe(401)
    const good = await bridgePost(request, channel, { content: 'Are you free at six?' })
    expect(good.status(), await good.text()).toBe(200)
    const own = await bridgePost(request, channel, { content: 'Sent by me', isFromMe: true })
    expect(await own.json()).toMatchObject({ data: { status: 'ignored', reason: 'own message' } })

    await page.goto(`/#settings/channels/${channel.id}`)
    await page.reload()
    const card = page.getByRole('main').getByRole('region', { name })
    await expect(card).toContainText('WhatsApp bridge: signed with X-Bridge-Token')
    await press(card.getByRole('button', { name: `${name} activity` }))
    const log = card.getByRole('list', { name: `${name} deliveries` }).getByRole('listitem')
    await expect(log.filter({ hasText: 'token mismatch' })).toContainText('rejected')
    await expect(log.filter({ hasText: 'own message' })).toContainText('ignored')
    const events = card.getByRole('list', { name: `${name} events` })
    await expect(events).toContainText('Message from Ada')
    await expect(events).not.toContainText('Sent by me')
    if (phone) {
      await expectFitsPhone(page, 'a WhatsApp bridge webhook with its deliveries')
    }
  } finally {
    await removeChannel(request, name)
  }
}
