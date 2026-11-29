import { test } from './support/fixtures.js'
import { bridgeMessageReachesTheCard } from './support/whatsapp-bridge.js'

test('a WhatsApp bridge webhook takes a forwarded message and shows it on its card', async ({ page, request }) => {
  await bridgeMessageReachesTheCard({ page, request, press: async (target) => target.click(), phone: false })
})
