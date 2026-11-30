import { SmallWebRTCTransport } from '@pipecat-ai/small-webrtc-transport'

export interface MicManager {
  updateMic: (micId: string) => Promise<void>
  readonly isMicEnabled: boolean
  tracks: () => { local: { audio?: MediaStreamTrack } }
}

export interface TransportInternals {
  attemptReconnection: (recreate?: boolean) => Promise<void>
  isReconnecting: boolean
  addUserMedia: () => Promise<void>
  getAudioTransceiver: () => RTCRtpTransceiver | undefined
  pc: RTCPeerConnection | null
  dc: RTCDataChannel | null
  _lastNegotiationError: unknown
  stop: (error?: unknown) => Promise<void>
  maxReconnectionAttempts: number
}

export interface TransportHooks {
  /** The transport builds a new peer connection; `negotiated` when the last offer was answered. */
  rebuilt: (negotiated: boolean) => void
  /** The transport stops, with the error that stopped it, if any. */
  stopped: (error: unknown) => void
  /** Whether a rebuild may start; the call's own budget replaces the transport's three tries. */
  mayRebuild: () => boolean
}

/** The status of a refused offer behind a transport error, or null. */
export function refusedStatus(error: unknown): number | null {
  const cause: unknown = error instanceof Error ? error.cause : undefined
  return cause instanceof Response ? cause.status : null
}

/** A switched microphone is a new track, which the peer connection only sends once handed it. */
export function sendLocalAudio(transport: SmallWebRTCTransport): void {
  const internals = transport as unknown as TransportInternals
  if (internals.pc !== null && internals.pc.signalingState !== 'closed') {
    internals.addUserMedia().catch(() => undefined)
  }
}

/** A dropped path is rebuilt with the same id; the EA keeps its session and the reply goes on. */
export function buildTransport(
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
  internals.maxReconnectionAttempts = Number.MAX_SAFE_INTEGER
  const reconnect = internals.attemptReconnection.bind(transport)
  internals.attemptReconnection = async (recreate = false) => {
    if (recreate && !hooks.mayRebuild()) {
      return
    }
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

/** Rebuilds a dropped path up to MAX_REBUILDS times in a row, then waits for a tap or the network. */
export class RebuildBudget {
  private spent = 0

  /** Whether one more rebuild may start now; counts it. */
  readonly take = (): boolean => {
    if (this.spent >= MAX_REBUILDS) {
      return false
    }
    this.spent += 1
    return true
  }

  readonly spentOut = (): boolean => this.spent >= MAX_REBUILDS

  /** The path connected, the user asked again, or the network came back. */
  readonly refill = (): void => {
    this.spent = 0
  }
}

const MAX_REBUILDS = 3

const HANG_UP_FLUSH_MS = 200

/** Tells the EA the user hangs up, so it ends the call at once rather than wait out a drop. */
export async function announceHangUp(channel: RTCDataChannel | null, send: () => void): Promise<void> {
  if (channel?.readyState !== 'open') {
    return
  }
  try {
    send()
  } catch {
    return
  }
  const until = Date.now() + HANG_UP_FLUSH_MS
  while (channel.bufferedAmount > 0 && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
