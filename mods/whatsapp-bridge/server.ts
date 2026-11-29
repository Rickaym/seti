import { defineMod } from '@seti/mod-api'
import { parseMessage } from './message.js'
import manifest from './seti-mod.json' with { type: 'json' }

/** Reads the bridge's message deliveries; Seti checks X-Bridge-Token before any of this runs. */
export const whatsappBridgeServer = defineMod({
  manifest,
  server: (api) => {
    api.registerWebhookSource('whatsapp', {
      parse: parseMessage,
      sample: () => ({
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sender: '15550100000',
          senderName: 'Test event from Seti',
          content: 'Test message from Seti',
          chatJID: '15550100000@s.whatsapp.net',
          isFromMe: false,
          messageId: 'test',
        }),
      }),
    })
  },
})
