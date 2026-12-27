import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EaCallStore } from './call-store'
import { micManager } from './mic-manager'

const STEPS = ['microphone', 'player', 'player again', 'recorder', 'offer', 'description'] as const
type Step = (typeof STEPS)[number]

/** The browser as the call sees it; a held step of the setup waits until the test lets it go. */
const world = vi.hoisted(() => ({
  held: new Map<string, Promise<void>>(),
  reached: [] as string[],
  tracks: [] as { readyState: string; stop: () => void }[],
  tickers: new Set<object>(),
  offers: 0,
}))

const reach = async (step: Step) => {
  world.reached.push(step)
  await world.held.get(step)
}

vi.mock('./ticker', () => ({
  everySecond: () => {
    const ticker = {}
    world.tickers.add(ticker)
    return () => {
      world.tickers.delete(ticker)
    }
  },
}))

vi.mock('@pipecat-ai/small-webrtc-transport', async (importActual) => {
  class FakeMedia {
    readonly isMicEnabled = true
    readonly supportsScreenShare = false
    private audio: { readyState: string; stop: () => void } | undefined
    setClientOptions() {
      return undefined
    }
    /** The client sets its devices up again as it connects; the microphone is open by then. */
    async initialize() {
      const again = this.audio !== undefined
      if (!again) {
        await this.updateMic()
      }
      await reach(again ? 'player again' : 'player')
    }
    async connect() {
      await reach('recorder')
    }
    async disconnect() {
      this.audio?.stop()
      await Promise.resolve()
    }
    async updateMic() {
      await reach('microphone')
      const track = {
        readyState: 'live',
        stop: () => {
          track.readyState = 'ended'
        },
      }
      world.tracks.push(track)
      this.audio = track
    }
    tracks() {
      return { local: this.audio === undefined ? {} : { audio: this.audio } }
    }
  }
  return { ...(await importActual<object>()), WavMediaManager: FakeMedia }
})

class FakePeer extends EventTarget {
  readonly iceGatheringState = 'complete'
  readonly iceConnectionState = 'new'
  readonly connectionState = 'new'
  readonly signalingState = 'stable'
  localDescription: object | null = null
  private readonly transceivers: object[] = []
  addTransceiver() {
    this.transceivers.push({ sender: { track: null, replaceTrack: async () => Promise.resolve() } })
  }
  getTransceivers() {
    return this.transceivers
  }
  getSenders() {
    return []
  }
  createDataChannel() {
    return Object.assign(new EventTarget(), { readyState: 'connecting', close: () => undefined })
  }
  async createOffer() {
    await reach('offer')
    return { type: 'offer', sdp: 'v=0' }
  }
  async setLocalDescription(offer: object) {
    await reach('description')
    this.localDescription = offer
  }
  close() {
    return undefined
  }
}

function hold(step: Step): () => void {
  let go: () => void = () => undefined
  world.held.set(
    step,
    new Promise((resolve) => {
      go = resolve
    }),
  )
  return () => {
    world.held.delete(step)
    go()
  }
}

const settle = async () =>
  new Promise((resolve) => {
    setTimeout(resolve, 20)
  })

const newStore = () =>
  new EaCallStore({
    loadEngine: async () => import('./engine'),
    preflight: () => null,
    iceServers: async () => Promise.resolve([]),
    probeMicrophone: async () => Promise.resolve(null),
    requestData: () => ({ timezone: 'Europe/Berlin', localTime: '2026-09-27T22:30:00+02:00' }),
    now: () => 1,
    hidden: () => false,
    mic: () => ({}),
    holdMic: () => undefined,
    endHold: () => undefined,
  })

/** Node reports a promise nobody awaits to the process; a browser asks the page first. */
const page = Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval })
let reporters: NodeJS.UnhandledRejectionListener[] = []
let strays: unknown[] = []
const askPage = (reason: unknown) => {
  const event = Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason })
  if (page.dispatchEvent(event)) {
    strays.push(reason)
  }
}

class PageRequest extends Request {
  constructor(input: string, init?: RequestInit) {
    super(new URL(input, 'https://seti.example'), init)
  }
}

const liveTracks = () => world.tracks.filter((track) => track.readyState === 'live').length

beforeEach(() => {
  world.held.clear()
  world.reached = []
  world.tracks = []
  world.tickers.clear()
  world.offers = 0
  strays = []
  reporters = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection').on('unhandledRejection', askPage)
  vi.stubGlobal('window', page)
  vi.stubGlobal('Request', PageRequest)
  vi.stubGlobal('navigator', {
    userAgent: 'test',
    mediaDevices: { getUserMedia: async () => Promise.reject(new Error()) },
  })
  vi.stubGlobal('RTCPeerConnection', FakePeer)
  vi.stubGlobal('fetch', async () => {
    world.offers += 1
    return new Promise(() => undefined)
  })
})

afterEach(() => {
  process.off('unhandledRejection', askPage)
  for (const reporter of reporters) {
    process.on('unhandledRejection', reporter)
  }
  expect(strays).toEqual([])
})

describe('a call that is still connecting', () => {
  it('sends one offer with the microphone and the ticker on', async () => {
    void newStore().connect()
    await vi.waitFor(() => {
      expect(world.offers).toBe(1)
    })
    expect(world.reached).toEqual(STEPS)
    expect([world.tickers.size, liveTracks()]).toEqual([1, 1])
  })

  it.each(STEPS)('ends for good when the user hangs up at the %s', async (step) => {
    const go = hold(step)
    const store = newStore()
    void store.connect()
    await vi.waitFor(() => {
      expect(world.reached).toContain(step)
    })
    await store.hangUp()
    go()
    await settle()
    expect(world.offers).toBe(0)
    expect(world.tickers.size).toBe(0)
    expect(liveTracks()).toBe(0)
    expect(store.getSnapshot().phase).toBe('idle')
  })

  it.each(STEPS)('gives way to a second call started at the %s', async (step) => {
    const go = hold(step)
    const store = newStore()
    void store.connect()
    await vi.waitFor(() => {
      expect(world.reached).toContain(step)
    })
    void store.connect()
    go()
    await vi.waitFor(() => {
      expect(world.offers).toBeGreaterThan(0)
    })
    await settle()
    expect([world.offers, world.tickers.size, liveTracks()]).toEqual([1, 1, 1])
    expect(store.getSnapshot().phase).toBe('connecting')
  })
})

describe('the microphone of a call that ended', () => {
  it('stops one a switch was opening and opens no other', async () => {
    const manager = micManager()
    const go = hold('microphone')
    const switched = manager.updateMic('')
    await settle()
    manager.close()
    go()
    await switched
    expect([world.tracks.length, liveTracks()]).toEqual([1, 0])
    await manager.updateMic('')
    expect(world.tracks).toHaveLength(1)
  })
})
