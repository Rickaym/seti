import { adapterCallKind } from '../messaging/registry.js'
import { WHATSAPP_ADAPTER } from '../messaging/whatsapp.js'
import { pendingInput } from '../pending-input.js'
import { announce } from '../permission-requests.js'
import { plainCall } from '../request-plain-call.js'
import { permissionRequests } from '../store/permissions.js'
import { whatsappNames, type WhatsappSighting } from '../store/whatsapp-names.js'

/** Words again each pending WhatsApp send that names one of these chats. */
async function rewordPendingSends(jids: ReadonlySet<string>): Promise<void> {
  for (const request of await permissionRequests.allPending()) {
    const input = pendingInput(request)
    const sends = adapterCallKind(WHATSAPP_ADAPTER, request.tool_name) === 'send'
    if (!sends || !WHATSAPP_ADAPTER.namesIn(input).some((jid) => jids.has(jid))) {
      continue
    }
    const plain = await plainCall(request.task_id, request.tool_name, input)
    const shown = plain === null ? undefined : await permissionRequests.setPlain(request.id, plain)
    if (shown !== undefined) {
      await announce(shown)
    }
  }
}

/** A chat stated twice in one batch keeps one sighting; two different names for it keep none. */
function agreed(sightings: readonly WhatsappSighting[]): WhatsappSighting[] {
  const byJid = new Map<string, WhatsappSighting | null>()
  for (const one of sightings) {
    const seen = byJid.get(one.jid)
    if (seen === undefined) {
      byJid.set(one.jid, one)
    } else if (seen !== null) {
      const clash = seen.name !== null && one.name !== null && seen.name !== one.name
      byJid.set(one.jid, clash ? null : { ...seen, name: seen.name ?? one.name, chatted: seen.chatted || one.chatted })
    }
  }
  return [...byJid.values()].filter((one): one is WhatsappSighting => one !== null)
}

/** Stores the chats Seti saw, then words again the pending sends to any whose name changed. */
export async function rememberWhatsappChats(
  sightings: readonly WhatsappSighting[],
  source: string,
  at: string,
): Promise<void> {
  const fresh = await whatsappNames.learn(agreed(sightings), source, at)
  if (fresh.length > 0) {
    await rewordPendingSends(new Set(fresh))
  }
}
