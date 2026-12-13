import type { MessagingAdapter } from '@seti/shared'
import { plainWhatsapp } from '../policy/plain-whatsapp.js'
import { whatsappSentIn } from '../threads/whatsapp-send.js'
import { whatsappDisplay, whatsappSendFields } from '../whatsapp/fields.js'
import { sendJids } from '../whatsapp/jid.js'
import { whatsappLookup } from '../whatsapp/lookup.js'
import { WHATSAPP_PROFILE } from './profiles.js'

/** WhatsApp behind the messaging seam: chats by JID, names Seti learned, follows per chat. */
export const WHATSAPP_ADAPTER: MessagingAdapter = {
  ...WHATSAPP_PROFILE,
  sendFields: whatsappSendFields,
  namesIn: sendJids,
  display: whatsappDisplay,
  words: async ({ tool, input }) => plainWhatsapp(tool, input, await whatsappLookup(input)),
  sentIn: whatsappSentIn,
  summary: async () => Promise.resolve(null),
}
