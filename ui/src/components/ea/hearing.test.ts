import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  evidenceOf,
  faultOf,
  HearingWatch,
  sentPackets,
  watchFreezes,
  type Evidence,
  type HearingState,
} from './hearing'

const report = (stats: object[]) => new Map(stats.map((s, i) => [String(i), s])) as unknown as RTCStatsReport

/** A peer connection whose stats move on as a call's do: packets leave, with sound or without. */
class FakePeer {
  connectionState: RTCPeerConnectionState = 'connected'
  packets = 0
  received = 0
  energy = 0
  sending = true
  /** The EA's audio arrives, as it does all call long while the path is up. */
  arriving = true
  /** Speech, the noise floor of a quiet room's open microphone, or a silenced one's exact zeros. */
  sound: 'speech' | 'quiet' | 'zeros' = 'speech'

  advance(): void {
    if (this.arriving) {
      this.received += 25
    }
    if (this.sending) {
      this.packets += 25
      this.energy += { speech: 1e-5, quiet: 1e-12, zeros: 0 }[this.sound]
    }
  }

  getStats(): RTCStatsReport {
    return report([
      { type: 'outbound-rtp', kind: 'audio', packetsSent: this.packets },
      { type: 'inbound-rtp', kind: 'audio', packetsReceived: this.received },
      { type: 'media-source', kind: 'audio', totalAudioEnergy: this.energy },
    ])
  }
}

const track = (readyState: MediaStreamTrackState, muted = false) => ({ readyState, muted }) as MediaStreamTrack

function rig({ reopens = true }: { reopens?: boolean } = {}) {
  const peer = new FakePeer()
  let mic = track('live')
  let visible = true
  let settling = false
  const states: HearingState[] = []
  const calls = { reopen: 0, rebuild: 0 }
  const watch = new HearingWatch({
    look: async () => Promise.resolve(evidenceOf(peer.connectionState, peer.getStats(), mic)),
    micOn: () => true,
    visible: () => visible,
    settling: () => settling,
    reopenMic: async () => {
      calls.reopen += 1
      if (reopens) {
        mic = track('live')
        peer.sound = 'speech'
        peer.sending = true
      }
      return Promise.resolve(reopens)
    },
    rebuild: () => {
      calls.rebuild += 1
      peer.connectionState = 'connected'
      peer.sending = true
    },
    report: (state) => states.push(state),
    now: Date.now,
  })
  const ticker = setInterval(() => {
    peer.advance()
  }, 500)
  const stop = watch.start()
  return {
    peer,
    states,
    calls,
    watch,
    setMic: (next: MediaStreamTrack) => {
      mic = next
    },
    setVisible: (next: boolean) => {
      visible = next
    },
    setSettling: (next: boolean) => {
      settling = next
    },
    stop: () => {
      stop()
      clearInterval(ticker)
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('evidence from stats', () => {
  it('reads the audio packets sent and the microphone energy', () => {
    const seen = evidenceOf('connected', new FakePeer().getStats(), track('live', true))
    expect(seen).toEqual({ mic: 'muted', path: 'connected', packets: 0, received: 0, energy: 0 })
    expect(sentPackets(report([{ type: 'outbound-rtp', kind: 'video', packetsSent: 3 }]))).toBeNull()
    expect(evidenceOf(null, undefined, null)).toEqual({
      mic: 'none',
      path: null,
      packets: null,
      received: null,
      energy: null,
    })
  })
})

describe('faultOf', () => {
  const look = (over: Partial<Evidence>): Evidence => ({
    mic: 'live',
    path: 'connected',
    packets: 100,
    received: 100,
    energy: 1,
    ...over,
  })

  it('finds the fault that keeps the EA from hearing', () => {
    expect(faultOf(look({}), look({ packets: 150, energy: 1.01 }), true)).toBeNull()
    expect(faultOf(look({}), look({ path: 'failed' }), true)).toBe('path')
    expect(faultOf(look({}), look({ path: null }), true)).toBe('path')
    expect(faultOf(look({}), look({ mic: 'ended' }), true)).toBe('mic')
    expect(faultOf(look({}), look({ mic: 'muted', packets: 150 }), true)).toBe('mic')
    expect(faultOf(look({}), look({ packets: 100, energy: 2 }), true)).toBe('path')
    expect(faultOf(look({}), look({ packets: 150, energy: 1 }), true)).toBe('silent')
    expect(faultOf(look({}), look({ packets: 150, energy: 1 + 1e-12 }), true)).toBeNull()
  })

  it('waits on a path that is connecting or only just disconnected, and on a muted call', () => {
    expect(faultOf(look({}), look({ path: 'connecting' }), true)).toBe('pending')
    expect(faultOf(look({}), look({ path: 'disconnected' }), true)).toBe('pending')
    expect(faultOf(look({ path: 'disconnected' }), look({ path: 'disconnected' }), true)).toBe('path')
    expect(faultOf(look({}), look({ mic: 'ended', packets: 150 }), false)).toBeNull()
    expect(faultOf(look({}), look({ packets: 150, energy: 1 }), false)).toBeNull()
  })
})

describe('HearingWatch', () => {
  it('stays quiet while the microphone is heard', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(call.states).toEqual([])
    expect(call.calls).toEqual({ reopen: 0, rebuild: 0 })
    call.stop()
  })

  it('reopens a microphone that ended while the phone slept, at once on return', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(2000)
    call.setVisible(false)
    call.peer.sending = false
    await vi.advanceTimersByTimeAsync(120_000)
    expect(call.calls.reopen).toBe(0)
    call.setMic(track('ended'))
    call.setVisible(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(call.calls).toEqual({ reopen: 1, rebuild: 0 })
    await vi.advanceTimersByTimeAsync(4000)
    expect(call.states).toEqual([])
    call.stop()
  })

  it('quietly reopens a live microphone that sends exact zeros after the page was frozen', async () => {
    const call = rig()
    call.setVisible(false)
    call.watch.froze()
    await vi.advanceTimersByTimeAsync(60_000)
    call.peer.sound = 'zeros'
    call.setVisible(true)
    await vi.advanceTimersByTimeAsync(2500)
    expect(call.calls).toEqual({ reopen: 1, rebuild: 0 })
    await vi.advanceTimersByTimeAsync(4000)
    expect(call.states).toEqual([])
    call.stop()
  })

  it('reopens the silent microphone of a frozen page once, and never rebuilds for silence', async () => {
    const call = rig({ reopens: false })
    call.setVisible(false)
    call.watch.froze()
    call.peer.sound = 'zeros'
    await vi.advanceTimersByTimeAsync(60_000)
    call.setVisible(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(call.calls).toEqual({ reopen: 1, rebuild: 0 })
    expect(call.states).toEqual([])
    call.stop()
  })

  for (const sound of ['quiet', 'zeros'] as const) {
    it(`leaves a ${sound} call alone after a hidden but unfrozen page comes back`, async () => {
      const call = rig()
      await vi.advanceTimersByTimeAsync(2000)
      call.setVisible(false)
      call.peer.sound = sound
      await vi.advanceTimersByTimeAsync(180_000)
      call.setVisible(true)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(call.calls).toEqual({ reopen: 0, rebuild: 0 })
      expect(call.states).toEqual([])
      call.stop()
    })
  }

  it('leaves a quiet microphone alone while the page was never hidden', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(2000)
    call.peer.sound = 'zeros'
    await vi.advanceTimersByTimeAsync(30_000)
    expect(call.states).toEqual([])
    expect(call.calls).toEqual({ reopen: 0, rebuild: 0 })
    call.stop()
  })

  it('waits out a microphone switch instead of mending it', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(2600)
    call.setSettling(true)
    call.setMic(track('ended'))
    call.peer.sending = false
    await vi.advanceTimersByTimeAsync(4000)
    call.setMic(track('live'))
    call.peer.sending = true
    call.setSettling(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(call.states).toEqual([])
    expect(call.calls).toEqual({ reopen: 0, rebuild: 0 })
    call.stop()
  })

  it('rebuilds a path that failed while the page was frozen', async () => {
    const call = rig()
    call.setVisible(false)
    await vi.advanceTimersByTimeAsync(60_000)
    call.peer.connectionState = 'failed'
    call.peer.sending = false
    call.setVisible(true)
    await vi.advanceTimersByTimeAsync(2500)
    expect(call.calls.rebuild).toBe(1)
    await vi.advanceTimersByTimeAsync(4000)
    expect(call.states).toEqual(['recovering', 'heard'])
    call.stop()
  })

  it('rebuilds a path whose packets stopped although it reads as connected', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(4000)
    call.peer.sending = false
    await vi.advanceTimersByTimeAsync(7000)
    expect(call.calls.rebuild).toBe(1)
    call.stop()
  })

  it('says it cannot hear once its tries fail, and tries again when asked', async () => {
    const call = rig({ reopens: false })
    await vi.advanceTimersByTimeAsync(2000)
    call.setMic(track('ended'))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(call.states.at(-1)).toBe('deaf')
    expect(call.calls.reopen).toBe(2)
    expect(call.calls.rebuild).toBe(1)

    await call.watch.recover()
    expect(call.states.at(-1)).toBe('recovering')
    expect(call.calls).toEqual({ reopen: 3, rebuild: 2 })
    call.setMic(track('live'))
    await vi.advanceTimersByTimeAsync(4000)
    expect(call.states.at(-1)).toBe('heard')
    call.stop()
  })

  it('says Reconnecting while no audio arrives from the EA, and Listening once it flows', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(4000)
    call.peer.arriving = false
    await vi.advanceTimersByTimeAsync(1500)
    expect(call.states).toEqual([])
    await vi.advanceTimersByTimeAsync(1500)
    expect(call.states).toEqual(['recovering'])
    call.peer.arriving = true
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.states).toEqual(['recovering', 'heard'])
    call.stop()
  })

  it('says Reconnecting at once on a disconnected path', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(2000)
    call.peer.connectionState = 'disconnected'
    await vi.advanceTimersByTimeAsync(600)
    expect(call.states).toEqual(['recovering'])
    call.stop()
  })

  it('says it cannot hear once the call spent its rebuilds, until audio flows again', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(2000)
    call.watch.giveUp()
    expect(call.states).toEqual(['deaf'])
    await vi.advanceTimersByTimeAsync(4000)
    expect(call.states).toEqual(['deaf', 'heard'])
    call.stop()
  })

  it('counts a path stuck connecting as down after two looks', async () => {
    const call = rig()
    await vi.advanceTimersByTimeAsync(2000)
    call.peer.connectionState = 'connecting'
    await vi.advanceTimersByTimeAsync(3500)
    expect(call.calls.rebuild).toBe(0)
    call.peer.connectionState = 'connecting'
    await vi.advanceTimersByTimeAsync(6000)
    expect(call.calls.rebuild).toBe(1)
    call.stop()
  })
})

describe('watchFreezes', () => {
  it('counts a late worker tick or a resume as a freeze, not a throttled one-second tick', () => {
    let tick: () => void = () => undefined
    let now = 0
    let froze = 0
    const page = new EventTarget()
    const stop = watchFreezes(
      () => {
        froze += 1
      },
      (next) => {
        tick = next
        return () => undefined
      },
      () => now,
      page,
    )
    for (let i = 0; i < 300; i += 1) {
      now += 1000
      tick()
    }
    expect(froze).toBe(0)
    now += 30_000
    tick()
    expect(froze).toBe(1)
    page.dispatchEvent(new Event('resume'))
    expect(froze).toBe(2)
    stop()
    page.dispatchEvent(new Event('resume'))
    expect(froze).toBe(2)
  })
})
