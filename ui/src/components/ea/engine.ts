import {
  PipecatClient,
  RTVIEvent,
  TransportStartError,
  type Participant,
  type RTVIMessage,
} from '@pipecat-ai/client-js'
import { SmallWebRTCTransport, WavMediaManager } from '@pipecat-ai/small-webrtc-transport'
import { eaCallEndMessage, type EaCallEndReason, type EaRequestData } from '@seti/shared'
import { withMicDefaults } from './audio-prefs'
import { micHealth, sourceEnergy, type Hearing } from './away'
import { listen } from './call-events'
import { QualityMeter } from './call-quality'
import type { CallHandlers, LiveCall } from './call-store'
import { inputKind } from './device-kind'
import { evidenceOf, HearingWatch, watchFreezes, type HearingDeps } from './hearing'
import { responseError } from './ice'
import { LinkMonitor } from './link-monitor'
import { describeBotError } from './media'
import { handOver, Rerouter, watchDevices } from './reroute'
import { everySecond } from './ticker'

const OFFER_PATH = '/api/ea/offer'

const ICE_FAILED =
  'The connection could not find a network path to the EA. Hover EA in the status bar and test the relay.'
const BOT_ERROR_TTL_MS = 10_000
/** The EA answers a rebuild of a call it no longer holds with 410: it ended the call. */
const GONE = 410
const STATS_EVERY_TICKS = 2

interface MicManager {
  updateMic: (micId: string) => Promise<void>
  readonly isMicEnabled: boolean
  tracks: () => { local: { audio?: MediaStreamTrack } }
}

/** The package types this class against an unpublished module, so it reads as unresolved. */
const WavManager = WavMediaManager as unknown as new () => MicManager

/** Switches run one at a time: the manager's own fallback on unplug can overlap ours and break it. */
function micManager(): MicManager & { switching: () => boolean } {
  const manager = new WavManager()
  const update = manager.updateMic.bind(manager)
  let queue = Promise.resolve()
  let open = 0
  manager.updateMic = async (micId) => {
    open += 1
    queue = queue
      .then(async () => update(micId))
      .catch(() => undefined)
      .finally(() => {
        open -= 1
      })
    return queue
  }
  return Object.assign(manager, { switching: () => open > 0 })
}

function withoutDevice(constraints: MediaTrackConstraints): MediaTrackConstraints {
  const copy = { ...constraints }
  delete copy.deviceId
  return copy
}

let micDefaults: () => MediaTrackConstraints = () => ({})
let micDefaultsInstalled = false

/** The recorder asks for a bare microphone, so requests get the chosen device and processing. */
function installMicDefaults(defaults: () => MediaTrackConstraints): void {
  micDefaults = defaults
  if (micDefaultsInstalled) {
    return
  }
  micDefaultsInstalled = true
  const media = navigator.mediaDevices
  const getUserMedia = media.getUserMedia.bind(media)
  media.getUserMedia = async (request) => getUserMedia(withMicDefaults(request, micDefaults()))
}

interface TransportInternals {
  attemptReconnection: (recreate?: boolean) => Promise<void>
  isReconnecting: boolean
  addUserMedia: () => Promise<void>
  getAudioTransceiver: () => RTCRtpTransceiver | undefined
  pc: RTCPeerConnection | null
  dc: RTCDataChannel | null
  _lastNegotiationError: unknown
  stop: (error?: unknown) => Promise<void>
}

interface TransportHooks {
  /** The transport builds a new peer connection; `negotiated` when the last offer was answered. */
  rebuilt: (negotiated: boolean) => void
  /** The transport stops, with the error that stopped it, if any. */
  stopped: (error: unknown) => void
}

/** The status of a refused offer behind a transport error, or null. */
function refusedStatus(error: unknown): number | null {
  const cause: unknown = error instanceof Error ? error.cause : undefined
  return cause instanceof Response ? cause.status : null
}

/** A switched microphone is a new track, which the peer connection only sends once handed it. */
function sendLocalAudio(transport: SmallWebRTCTransport): void {
  const internals = transport as unknown as TransportInternals
  if (internals.pc !== null && internals.pc.signalingState !== 'closed') {
    internals.addUserMedia().catch(() => undefined)
  }
}

/** A dropped path is rebuilt with the same id; the EA keeps its session and the reply goes on. */
function buildTransport(
  iceServers: RTCIceServer[],
  mediaManager: MicManager,
  hooks: TransportHooks,
): SmallWebRTCTransport {
  const transport = new SmallWebRTCTransport({
    iceServers,
    waitForICEGathering: true,
    mediaManager,
  })
  const internals = transport as unknown as TransportInternals
  const reconnect = internals.attemptReconnection.bind(transport)
  internals.attemptReconnection = async (recreate = false) => {
    if (recreate) {
      hooks.rebuilt(internals._lastNegotiationError === null)
    }
    await reconnect(recreate)
  }
  const stop = internals.stop.bind(transport)
  internals.stop = async (error) => {
    hooks.stopped(error)
    await stop(error)
  }
  return transport
}

/** The offer request answers with the raw Response when it is refused, sometimes as the cause. */
async function connectError(e: unknown): Promise<string> {
  const cause: unknown = e instanceof Error ? e.cause : undefined
  if (e instanceof Response) {
    return responseError(e, 'The offer')
  }
  if (cause instanceof Response) {
    return responseError(cause, 'The offer')
  }
  const text = e instanceof Error ? e.message : String(e)
  return text.trim() === '' ? 'Could not connect to the EA.' : text
}

let swallowing = false

/** The transport rejects an internal promise nobody awaits when a call stops while connecting. */
function swallowTransportStartErrors(): void {
  if (swallowing) {
    return
  }
  swallowing = true
  window.addEventListener('unhandledrejection', (event) => {
    if (event.reason instanceof TransportStartError) {
      event.preventDefault()
    }
  })
}

/** Pings the bot each second, as the transport pings on page timers, and reads the path. */
function keepAlive(transport: SmallWebRTCTransport, link: LinkMonitor, meter: QualityMeter): () => void {
  const internals = transport as unknown as TransportInternals
  let ticks = 0
  return everySecond(() => {
    const channel = internals.dc
    if (channel?.readyState === 'open') {
      channel.send(`ping: ${String(Date.now())}`)
    }
    link.observe(internals.pc?.connectionState, internals.pc?.iceConnectionState)
    ticks += 1
    if (ticks % STATS_EVERY_TICKS === 0) {
      internals.pc?.getStats().then(meter.sample, () => undefined)
    }
  })
}

/** The sender that carries the microphone, once the peer connection exists. */
function micSender(transport: SmallWebRTCTransport): RTCRtpSender | null {
  const internals = transport as unknown as TransportInternals
  return internals.pc === null ? null : (internals.getAudioTransceiver()?.sender ?? null)
}

/** Follows headsets mid-call, and reports the kind of each microphone the call opens. */
function routeCall(manager: MicManager, transport: SmallWebRTCTransport, handlers: CallHandlers): Rerouter {
  return new Rerouter({
    run: async () =>
      handOver({
        reopen: async () => manager.updateMic(''),
        micOn: () => manager.isMicEnabled,
        track: () => manager.tracks().local.audio ?? null,
        sender: () => micSender(transport),
        reattach: handlers.reattach,
      }),
    later: (task, ms) => {
      const timer = window.setTimeout(task, ms)
      return () => {
        window.clearTimeout(timer)
      }
    },
    now: Date.now,
    rerouted: () => {
      handlers.dispatch({ type: 'route', event: { kind: 'rerouted' } })
    },
  })
}

/** Watches that the microphone reaches the EA, and mends the call when it does not. */
function watchHearing(
  transport: SmallWebRTCTransport,
  manager: MicManager & { switching: () => boolean },
  mend: Pick<HearingDeps, 'reopenMic' | 'rebuild' | 'report'>,
): HearingWatch {
  const internals = transport as unknown as TransportInternals
  return new HearingWatch({
    look: async () => {
      const pc = internals.pc
      if (pc === null) {
        return null
      }
      const report = await pc.getStats().catch(() => undefined)
      return evidenceOf(pc.connectionState, report, manager.tracks().local.audio ?? null)
    },
    micOn: () => manager.isMicEnabled,
    visible: () => document.visibilityState === 'visible',
    settling: manager.switching,
    now: Date.now,
    ...mend,
  })
}

interface EndNote {
  text: string | null
  reason: EaCallEndReason
  at: number
}

/** A pipecat client over SmallWebRTC; what happens shortly before a drop explains it. */
export function createCall(
  iceServers: RTCIceServer[],
  handlers: CallHandlers,
  mic: () => MediaTrackConstraints,
): LiveCall {
  const { dispatch, dropped } = handlers
  swallowTransportStartErrors()
  let systemDefault = false
  const opens = () => (systemDefault ? withoutDevice(mic()) : mic())
  installMicDefaults(opens)
  let stopping = false
  let note: EndNote | null = null
  const recent = () => (note !== null && Date.now() - note.at < BOT_ERROR_TTL_MS ? note : null)
  const recentReason = () => recent()?.text ?? null
  const manager = micManager()
  const link = new LinkMonitor((reconnecting) => {
    dispatch({ type: 'link', reconnecting, at: Date.now() })
    if (!reconnecting && note?.reason === 'ice-failed') {
      note = null
    }
  })
  const meter = new QualityMeter()
  let mending = false
  const transport = buildTransport(iceServers, manager, {
    rebuilt: (negotiated) => {
      meter.rebuilt()
      if (negotiated && !mending) {
        note = { text: ICE_FAILED, reason: 'ice-failed', at: Date.now() }
      }
      mending = false
      link.rebuilding()
    },
    stopped: (error) => {
      if (refusedStatus(error) === GONE) {
        note = { text: null, reason: 'server-closed', at: Date.now() }
      }
    },
  })
  const rerouter = routeCall(manager, transport, handlers)
  const ears = watchHearing(transport, manager, {
    reopenMic: rerouter.reroute,
    rebuild: () => {
      const internals = transport as unknown as TransportInternals
      if (!internals.isReconnecting) {
        mending = true
        void internals.attemptReconnection(true)
      }
    },
    report: (hearing) => {
      dispatch({ type: 'hearing', hearing })
    },
  })
  let choseDevice = false
  let stopPings: () => void = () => undefined
  let stopWatching: () => void = () => undefined
  let stopEars: () => void = () => undefined
  const release = () => {
    stopPings()
    stopWatching()
    stopEars()
    rerouter.stop()
  }

  const client = new PipecatClient({
    transport,
    enableMic: true,
    enableCam: false,
    callbacks: {
      onDisconnected: () => {
        release()
        if (!stopping) {
          dropped(recentReason(), recent()?.reason ?? 'server-closed')
        }
      },
    },
  })
  client.on(RTVIEvent.Error, (message: RTVIMessage) => {
    const text = describeBotError(message.data)
    if (text !== null) {
      note = { text, reason: 'bot-error', at: Date.now() }
    }
  })
  client.on(RTVIEvent.ServerMessage, (data: unknown) => {
    if (eaCallEndMessage.safeParse(data).success) {
      note = { text: null, reason: 'bot-idle', at: Date.now() }
    }
  })
  client.on(RTVIEvent.TrackStarted, (track: MediaStreamTrack, participant?: Participant) => {
    if (track.kind === 'audio' && participant?.local === true) {
      sendLocalAudio(transport)
      const input = inputKind(track.label, opens().deviceId !== undefined)
      dispatch({ type: 'route', event: { kind: 'input', input } })
    }
  })
  client.on(RTVIEvent.DeviceError, () => {
    if (choseDevice) {
      choseDevice = false
      systemDefault = true
      client.updateMic('')
    }
  })
  listen(client, dispatch)

  return {
    connect: async (requestData: EaRequestData) => {
      await client.initDevices()
      stopPings = keepAlive(transport, link, meter)
      await client.connect({ webrtcRequestParams: { endpoint: OFFER_PATH, requestData } })
      if (!stopping) {
        stopWatching = watchDevices(navigator.mediaDevices, rerouter.devicesChanged)
        const stopLooks = ears.start()
        const stopFreezes = watchFreezes(ears.froze)
        stopEars = () => {
          stopLooks()
          stopFreezes()
        }
      }
    },
    stop: async () => {
      stopping = true
      release()
      client.tracks().local.audio?.stop()
      await client.disconnect().catch(() => undefined)
    },
    enableMic: (on: boolean) => {
      client.enableMic(on)
    },
    switchMic: (deviceId: string | null) => {
      choseDevice = deviceId !== null
      systemDefault = false
      rerouter.switched()
      client.updateMic(deviceId ?? '')
    },
    reroute: rerouter.reroute,
    recover: ears.recover,
    send: (type: string) => {
      client.sendClientMessage(type)
    },
    hearing: async (): Promise<Hearing> => {
      const stats = await (transport as unknown as TransportInternals).pc?.getStats().catch(() => undefined)
      return {
        mic: micHealth(manager.tracks().local.audio ?? null),
        energy: stats === undefined ? null : sourceEnergy(stats),
      }
    },
    failure: async (e: unknown) => recentReason() ?? connectError(e),
    quality: meter.quality,
  }
}
