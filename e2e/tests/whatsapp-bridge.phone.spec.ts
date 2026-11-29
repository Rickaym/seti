import { test } from './support/fixtures.js'
import { bridgeMessageReachesTheCard } from './support/whatsapp-bridge.js'

test('a WhatsApp bridge webhook is made on a phone and shows a forwarded message', async ({ page, request }) => {
  await bridgeMessageReachesTheCard({ page, request, press: async (target) => target.tap(), phone: true })
})
