import { RECOGNITIONS, type MessagingProfile } from '@seti/shared'
import { WHATSAPP_TOOLS } from '../policy/plain-whatsapp.js'

/** WhatsApp through a bridge the user runs on the host, such as whatsapp-mcp. */
export const WHATSAPP_PROFILE: MessagingProfile = {
  service: 'whatsapp',
  label: RECOGNITIONS.whatsapp.label,
  proof: { kind: 'host_program', words: ['whatsapp'] },
  tools: WHATSAPP_TOOLS,
}

/** The services Seti recognises through an adapter, by what proves a server is each. */
export const MESSAGING_PROFILES: readonly MessagingProfile[] = [WHATSAPP_PROFILE]
