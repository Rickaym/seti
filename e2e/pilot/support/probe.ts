import type { BrowserContext, Page } from '@playwright/test'

interface ProbeEvent {
  t: number
  kind: string
  value: string
}

interface ProbeState {
  pcs: RTCPeerConnection[]
  mics: MediaStreamTrack[]
  events: ProbeEvent[]
}

type ProbeWindow = Window & { pilot?: ProbeState }

/** One look at the page: what it shows and what its WebRTC stack reports. */
export interface Sample {
  t: number
  status: string | null
  toasts: string[]
  visibility: DocumentVisibilityState
  pcs: number
  conn: string | null
  ice: string | null
  sent: number | null
  received: number | null
  /** The EA's voice as the page received it: totalAudioEnergy of inbound audio. */
  inEnergy: number | null
  /** The caller's microphone as the page sent it: totalAudioEnergy of the media source. */
  micEnergy: number | null
  mic: { state: string; muted: boolean; enabled: boolean; label: string } | null
  events: ProbeEvent[]
}

/** Watches every peer connection, microphone and visibility change the page makes. */
function installProbe(): void {
  const state: ProbeState = { pcs: [], mics: [], events: [] }
  ;(window as ProbeWindow).pilot = state
  const note = (kind: string, value: string) => {
    state.events.push({ t: Date.now(), kind, value })
  }
  const Native = window.RTCPeerConnection
  class Watched extends Native {
    constructor(config?: RTCConfiguration) {
      super(config)
      const index = String(state.pcs.length)
      state.pcs.push(this)
      note('pc-new', index)
      this.addEventListener('connectionstatechange', () => {
        note('pc-state', `${index}:${this.connectionState}`)
      })
      this.addEventListener('iceconnectionstatechange', () => {
        note('ice-state', `${index}:${this.iceConnectionState}`)
      })
    }
  }
  window.RTCPeerConnection = Watched
  const media = navigator.mediaDevices
  const open = media.getUserMedia.bind(media)
  media.getUserMedia = async (request) => {
    const stream = await open(request)
    for (const track of stream.getAudioTracks()) {
      state.mics.push(track)
      note('mic-open', track.label)
      track.addEventListener('ended', () => {
        note('mic-ended', track.label)
      })
      track.addEventListener('mute', () => {
        note('mic-muted', track.label)
      })
      track.addEventListener('unmute', () => {
        note('mic-unmuted', track.label)
      })
    }
    return stream
  }
  document.addEventListener('visibilitychange', () => {
    note('visibility', document.visibilityState)
  })
  window.addEventListener('pagehide', () => {
    note('pagehide', '')
  })
}

export async function probe(context: BrowserContext): Promise<void> {
  await context.addInitScript(installProbe)
}

export async function sample(page: Page): Promise<Sample> {
  return page.evaluate(async () => {
    const state = (window as ProbeWindow).pilot ?? { pcs: [], mics: [], events: [] }
    const pc = state.pcs.at(-1)
    const found = { sent: null, received: null, inEnergy: null, micEnergy: null } as Record<string, number | null>
    if (pc !== undefined && pc.connectionState !== 'closed') {
      const report = await pc.getStats()
      report.forEach((stat: Record<string, unknown>) => {
        if (stat.kind !== 'audio') {
          return
        }
        if (stat.type === 'outbound-rtp') {
          found.sent = Number(stat.packetsSent)
        } else if (stat.type === 'inbound-rtp') {
          found.received = Number(stat.packetsReceived)
          found.inEnergy = Number(stat.totalAudioEnergy ?? 0)
        } else if (stat.type === 'media-source') {
          found.micEnergy = Number(stat.totalAudioEnergy ?? 0)
        }
      })
    }
    const mic = state.mics.at(-1)
    const toasts = [...document.querySelectorAll('[data-notice="toast"]')].map((each) => each.textContent)
    return {
      t: Date.now(),
      status:
        document.querySelector('[data-testid="ea-bar-status"], [data-testid="ea-call-status"]')?.textContent ?? null,
      toasts,
      visibility: document.visibilityState,
      pcs: state.pcs.length,
      conn: pc?.connectionState ?? null,
      ice: pc?.iceConnectionState ?? null,
      sent: found.sent ?? null,
      received: found.received ?? null,
      inEnergy: found.inEnergy ?? null,
      micEnergy: found.micEnergy ?? null,
      mic:
        mic === undefined ? null : { state: mic.readyState, muted: mic.muted, enabled: mic.enabled, label: mic.label },
      events: state.events.splice(0),
    }
  })
}
