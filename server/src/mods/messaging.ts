import { modServiceOf, type Disposer, type ModCapability, type ModManifest, type ModMessagingCall } from '@seti/shared'
import { errorText } from '../error-text.js'
import { markedServers } from '../mcp-mark-entries.js'
import { canonical } from '../messaging/mod-adapter.js'
import { modAdapterRefusal, modMessagingAdapters, type ModReader } from '../messaging/mod-adapters.js'
import { pendingInput } from '../pending-input.js'
import { announce } from '../permission-requests.js'
import { pendingOnceRecorded } from '../recording-requests.js'
import { plainCall } from '../request-plain-call.js'
import { modLogs } from '../store/mod-logic.js'
import { permissionRequests } from '../store/permissions.js'
import { fireModEvent } from './logic/service.js'

/** What registering one adapter needs: the mod, what it was granted, and where its disposers go. */
export interface AdapterRegistration {
  manifest: ModManifest
  id: string
  read: ModReader
  granted: readonly ModCapability[]
  track: (dispose: Disposer) => Disposer
}

const nothing: Disposer = () => undefined

/** The requests already worded again, so a reading read twice never changes a card twice. */
const reworded = new Set<string>()

/** How many request ids `reworded` keeps before it starts again; old ones are long answered. */
const REWORDED_KEPT = 1000

/** Words again each pending request of this call, once, after a mod's reading came after its card. */
export async function rewordPending(tool: string, input: Record<string, unknown>): Promise<void> {
  const call = canonical(input)
  for (const request of await pendingOnceRecorded()) {
    const pending = pendingInput(request)
    if (request.tool_name !== tool || reworded.has(request.id) || canonical(pending) !== call) {
      continue
    }
    if (reworded.size >= REWORDED_KEPT) {
      reworded.clear()
    }
    reworded.add(request.id)
    const plain = await plainCall(request.task_id, request.tool_name, pending)
    const shown = plain === null ? undefined : await permissionRequests.setPlain(request.id, plain)
    if (shown !== undefined) {
      await announce(shown)
    }
  }
}

async function refuse(manifest: ModManifest, label: string, why: string): Promise<Disposer> {
  await modLogs.system(manifest.id, `Seti did not register the messaging adapter ${label}: ${why}`, 'warn')
  return nothing
}

/**
 * Registers one messaging adapter the manifest declares, unless Seti refuses it: outside the
 * mod's messaging.adapter grant, or over a host Seti's own adapters, a server the user marked or
 * another mod reads. A refusal goes to the mod's log and leaves the rest of the mod running.
 */
export async function registerModAdapter(registration: AdapterRegistration): Promise<Disposer> {
  const { manifest, id, read, granted, track } = registration
  const declared = manifest.contributes.messagingAdapters.find((entry) => entry.id === id)
  if (declared === undefined) {
    throw new Error(`${manifest.id} registers the messaging adapter ${id}, which its manifest does not declare`)
  }
  const capability = granted.find((entry) => entry.name === 'messaging.adapter')
  if (capability?.name !== 'messaging.adapter') {
    return refuse(manifest, declared.label, 'the mod was not granted messaging.adapter')
  }
  const reaches = granted.flatMap((one) => (one.name === 'net.fetch' || one.name === 'connection' ? one.hosts : []))
  const service = modServiceOf(manifest.id, id)
  const posts = granted.some((one) => one.name === 'chat.post')
  const entry = {
    service,
    mod: manifest.id,
    modName: manifest.name,
    declared,
    read,
    reaches,
    posts,
    late: rewordPending,
  }
  const marked = (await markedServers()).filter((server) => server.service !== entry.service)
  const refusal = modAdapterRefusal(entry, capability.hosts, marked)
  if (refusal !== null) {
    return refuse(manifest, declared.label, refusal)
  }
  try {
    return track(modMessagingAdapters.register(entry))
  } catch (e) {
    return refuse(manifest, declared.label, errorText(e))
  }
}

/** A third-party mod's reading, as an onMessaging event in its sandbox; a failure is no reading. */
const logicReader =
  (manifest: ModManifest, adapterId: string): ModReader =>
  async ({ tool, input }: ModMessagingCall) => {
    const event = { kind: 'messaging' as const, adapterId, tool, input: { ...input } }
    const result = await fireModEvent(manifest.id, event, { caller: 'messaging' })
    if (!result.ok) {
      throw new Error(result.error.message)
    }
    return result.value
  }

/** Registers each messaging adapter a third-party mod declares, read by its logic. */
export async function registerLogicAdapters(
  manifest: ModManifest,
  granted: readonly ModCapability[],
  track: (dispose: Disposer) => Disposer,
): Promise<void> {
  for (const declared of manifest.contributes.messagingAdapters) {
    await registerModAdapter({ manifest, id: declared.id, read: logicReader(manifest, declared.id), granted, track })
  }
}
