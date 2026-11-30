import { micHealth, sourceEnergy, type MicHealth } from './away'
import { everySecond } from './ticker'

/** What the page can see of its microphone reaching the EA, from one look at the call. */
export interface Evidence {
  mic: MicHealth
  /** The peer connection's state; null when there is none. */
  path: RTCPeerConnectionState | null
  /** Audio packets sent so far; null when the browser reports none. */
  packets: number | null
  /** Audio packets received from the EA so far, which it sends all call long; null when none. */
  received: number | null
  /** The microphone's total audio energy so far; null when the browser reports none. */
  energy: number | null
}

/** Whether the EA hears the call now, is being reconnected to it, or cannot hear it. */
export type HearingState = 'heard' | 'recovering' | 'deaf'

/** Why the EA cannot hear: the mic stopped, it sends only digital silence, or the path is down. */
type Fault = 'mic' | 'silent' | 'path'

/** A path still connecting, or just disconnected, is judged on the next look. */
type Verdict = Fault | 'pending' | null

/** A look at the call is judged against one this long before. */
const WINDOW_MS = 3000
/** After the page comes back, the first judgement waits only this long. */
const RETURN_WINDOW_MS = 1500
const TICK_MS = 500
/** Automatic tries per fault before the call says it cannot hear. */
const AUTO_TRIES = 2
/** Looks in a row that find the path still connecting before it counts as down. */
const PENDING_LOOKS = 2

/** The EA sends audio all call long; none for this long means the path is down. */
const STALL_MS = 2000

/** A worker's one-second tick this late means the page was frozen, not merely throttled. */
const FROZEN_GAP_MS = 5000

const DOWN = new Set<RTCPeerConnectionState | null>([null, 'failed', 'closed'])

interface StatsLike {
  values: () => IterableIterator<unknown>
}

function audioCount(report: StatsLike, type: string, field: string): number | null {
  for (const stat of report.values() as IterableIterator<Record<string, unknown>>) {
    const value = stat[field]
    if (stat.type === type && stat.kind === 'audio' && typeof value === 'number') {
      return value
    }
  }
  return null
}

/** Audio packets the call has sent, from the peer connection's outbound stats. */
export const sentPackets = (report: StatsLike): number | null => audioCount(report, 'outbound-rtp', 'packetsSent')

const receivedPackets = (report: StatsLike): number | null => audioCount(report, 'inbound-rtp', 'packetsReceived')

/** One look at the call from its peer connection, stats and microphone track. */
export function evidenceOf(
  path: RTCPeerConnectionState | null,
  report: RTCStatsReport | undefined,
  track: MediaStreamTrack | null,
): Evidence {
  return {
    mic: micHealth(track),
    path,
    packets: report === undefined ? null : sentPackets(report),
    received: report === undefined ? null : receivedPackets(report),
    energy: report === undefined ? null : sourceEnergy(report),
  }
}

const grew = (before: number | null, after: number | null, by: number): boolean =>
  before === null || after === null || after - before > by

/** What keeps the EA from hearing, against the look before; null when nothing does. */
export function faultOf(before: Evidence, now: Evidence, micOn: boolean): Verdict {
  if (DOWN.has(now.path) || (now.path === 'disconnected' && before.path === 'disconnected')) {
    return 'path'
  }
  if (micOn && now.mic !== 'live') {
    return 'mic'
  }
  if (now.path !== 'connected') {
    return 'pending'
  }
  if (!grew(before.packets, now.packets, 0)) {
    return 'path'
  }
  return micOn && !grew(before.energy, now.energy, 0) ? 'silent' : null
}

export interface HearingDeps {
  /** A look at the call now; null once it has no peer connection. */
  look: () => Promise<Evidence | null>
  micOn: () => boolean
  visible: () => boolean
  /** The microphone is being switched or reopened on purpose; its evidence waits until done. */
  settling: () => boolean
  /** Opens the microphone again and sends its new track; resolves to whether it did. */
  reopenMic: () => Promise<boolean>
  /** Builds a new peer connection to the EA in the same session. */
  rebuild: () => void
  report: (state: HearingState) => void
  now: () => number
}

interface Baseline {
  at: number
  evidence: Evidence
  window: number
}

/**
 * Calls `froze` after the page was frozen, as a phone freezes a page in the background: on
 * Chrome's resume event, or when a worker's one-second tick comes late. A desktop page in the
 * background is only throttled, and its worker keeps time, so it never counts as frozen.
 */
export function watchFreezes(
  froze: () => void,
  every: (tick: () => void) => () => void = everySecond,
  now: () => number = () => performance.now(),
  page: EventTarget = document,
): () => void {
  let last = now()
  const stopTicks = every(() => {
    const at = now()
    if (at - last > FROZEN_GAP_MS) {
      froze()
    }
    last = at
  })
  page.addEventListener('resume', froze)
  return () => {
    stopTicks()
    page.removeEventListener('resume', froze)
  }
}

/**
 * Checks while the page is shown that the call's audio reaches the EA, from evidence rather than
 * the call's phase: the microphone track is live, the path is up and packets leave. Silence alone
 * is the user being quiet; only after the page was frozen do exact zeros count, and then they get
 * one quiet reopen of the microphone. A dropped microphone is reopened quietly first; a path
 * that is down is rebuilt and the call says "Reconnecting"; once that fails it cannot hear.
 */
export class HearingWatch {
  private readonly deps: HearingDeps
  private baseline: Baseline | null = null
  private away = false
  /** The page was frozen since the watch last heard sound, so exact zeros may be the system's. */
  private frozen = false
  private busy = false
  private tries = 0
  private pending = 0
  /** What mending found: heard, recovering or deaf; the shown state adds a stalled path. */
  private mended: HearingState = 'heard'
  private shown: HearingState = 'heard'
  /** The EA's audio packets last seen, and when their count last grew. */
  private flow: { received: number; at: number } | null = null
  private stalled = false

  constructor(deps: HearingDeps) {
    this.deps = deps
  }

  /** Looks at the call every TICK_MS; returns the stop. */
  readonly start = (): (() => void) => {
    const timer = setInterval(() => void this.tick(), TICK_MS)
    return () => {
      clearInterval(timer)
    }
  }

  /** The page was frozen: the next silent look on return may be a silenced microphone. */
  readonly froze = (): void => {
    this.frozen = true
  }

  /** The call spent its rebuilds: it says it cannot hear and offers Reconnect. */
  readonly giveUp = (): void => {
    this.tries = AUTO_TRIES
    this.set('deaf')
  }

  /** The user asked to reconnect: one more round of recovery, whatever the count. */
  readonly recover = async (): Promise<void> => {
    this.tries = AUTO_TRIES - 1
    await this.mend('path', null)
  }

  readonly tick = async (): Promise<void> => {
    if (this.busy) {
      return
    }
    if (!this.deps.visible()) {
      this.away = true
      this.baseline = null
      this.flow = null
      return
    }
    if (this.deps.settling()) {
      this.baseline = null
      this.pending = 0
      return
    }
    this.busy = true
    try {
      await this.judge()
    } finally {
      this.busy = false
    }
  }

  private async judge(): Promise<void> {
    const evidence = await this.deps.look()
    if (evidence === null) {
      return
    }
    const now = this.deps.now()
    this.follow(evidence, now)
    const base = this.baseline
    if (base === null) {
      await this.begin(evidence, now)
      return
    }
    if (now - base.at < base.window) {
      return
    }
    this.baseline = { at: now, evidence, window: WINDOW_MS }
    const verdict = faultOf(base.evidence, evidence, this.deps.micOn())
    this.pending = verdict === 'pending' ? this.pending + 1 : 0
    if (verdict === 'silent') {
      await this.unsilence()
    } else if (verdict === null) {
      this.tries = 0
      this.frozen = false
      this.set('heard')
    } else if (verdict !== 'pending') {
      await this.mend(verdict, evidence)
    } else if (this.pending >= PENDING_LOOKS) {
      this.pending = 0
      await this.mend('path', evidence)
    }
  }

  /** Takes a fresh baseline; back from the background, a dropped microphone is reopened at once. */
  private async begin(evidence: Evidence, now: number): Promise<void> {
    const returned = this.away
    this.away = false
    this.tries = returned ? 0 : this.tries
    this.baseline = { at: now, evidence, window: returned ? RETURN_WINDOW_MS : WINDOW_MS }
    if (returned && this.deps.micOn() && evidence.mic !== 'live' && evidence.path === 'connected') {
      await this.mend('mic', evidence)
    }
  }

  /** Exact zeros after a freeze get one quiet reopen; otherwise silence is the user being quiet. */
  private async unsilence(): Promise<void> {
    if (!this.frozen) {
      return
    }
    this.frozen = false
    await this.deps.reopenMic()
    this.baseline = null
  }

  /** A dropped mic is first reopened quietly; then the path is rebuilt and the call says so. */
  private async mend(fault: Exclude<Fault, 'silent'>, evidence: Evidence | null): Promise<void> {
    if (this.tries >= AUTO_TRIES) {
      this.set('deaf')
      return
    }
    this.tries += 1
    const quiet = fault === 'mic' && this.tries === 1
    if (!quiet) {
      this.set('recovering')
    }
    if (fault === 'mic' || evidence?.mic !== 'live') {
      await this.deps.reopenMic()
    }
    if (!quiet) {
      this.deps.rebuild()
    }
    this.baseline = null
  }

  /** A path that is down or brings no audio from the EA shows "Reconnecting" until audio flows. */
  private follow({ received, path }: Evidence, now: number): void {
    const flow = this.flow
    if (received !== null && (flow === null || received > flow.received)) {
      this.flow = { received, at: now }
    }
    const silentPath = flow !== null && received !== null && received <= flow.received && now - flow.at > STALL_MS
    this.stalled = path === 'disconnected' || path === 'failed' || silentPath
    this.show()
  }

  private set(state: HearingState): void {
    this.mended = state
    this.show()
  }

  private show(): void {
    const state = this.mended === 'heard' && this.stalled ? 'recovering' : this.mended
    if (state !== this.shown) {
      this.shown = state
      this.deps.report(state)
    }
  }
}
