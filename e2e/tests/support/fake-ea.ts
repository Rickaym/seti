import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page, Request } from '@playwright/test'
import type { EaChatEvent, EaChatInput } from '@seti/shared'

interface Answer {
  sdp: string
  type: 'answer'
  pc_id: string
}

interface FakeBot {
  pc: RTCPeerConnection | null
  /** The bot's voice, sent all call long as the EA sends audio even while quiet. */
  voice: MediaStreamTrack | null
  channel: RTCDataChannel | null
  closed: boolean
  /** Types of the RTVI client messages the page sent. */
  received: string[]
  /** When each keep-alive ping arrived, in ms since the epoch. */
  pings: number[]
  /** The energy of the microphone audio the bot has played so far. */
  heard: number
}

type FakeWindow = Window & { fakeEa?: FakeBot }

/** Answers an offer from a peer connection inside the page that speaks just enough RTVI. */
async function answerInPage(page: Page, offer: string): Promise<Answer> {
  return page.evaluate(async (sdp) => {
    const pc = new RTCPeerConnection()
    const bot: FakeBot = { pc, voice: null, channel: null, closed: false, received: [], pings: [], heard: 0 }
    ;(window as FakeWindow).fakeEa = bot
    pc.ondatachannel = ({ channel }) => {
      bot.channel = channel
      channel.addEventListener('close', () => {
        bot.closed = true
      })
      channel.addEventListener('message', ({ data }) => {
        const text = String(data)
        if (text.startsWith('ping')) {
          bot.pings.push(Date.now())
        }
        if (!text.startsWith('{')) {
          return
        }
        const message = JSON.parse(text) as { id?: string; label?: string; type?: string; data?: { t?: string } }
        if (message.label === 'rtvi-ai' && message.type === 'client-message') {
          bot.received.push(message.data?.t ?? '')
        }
        if (message.label === 'rtvi-ai' && message.type === 'client-ready') {
          const ready = { label: 'rtvi-ai', type: 'bot-ready', id: message.id, data: { version: '2.2.0' } }
          channel.send(JSON.stringify(ready))
        }
      })
    }
    pc.ontrack = ({ track }) => {
      if (track.kind !== 'audio') {
        return
      }
      const stream = new MediaStream([track])
      const sink = new Audio()
      sink.srcObject = stream
      sink.muted = true
      void sink.play().catch(() => undefined)
      const listening = new AudioContext()
      const analyser = listening.createAnalyser()
      listening.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      setInterval(() => {
        analyser.getFloatTimeDomainData(samples)
        for (const sample of samples) {
          bot.heard += sample * sample
        }
      }, 100)
    }
    await pc.setRemoteDescription({ type: 'offer', sdp })
    const context = new AudioContext()
    const tone = context.createOscillator()
    const out = context.createMediaStreamDestination()
    tone.connect(out)
    tone.start()
    const [audio] = out.stream.getAudioTracks()
    const [transceiver] = pc.getTransceivers()
    if (audio !== undefined && transceiver !== undefined) {
      bot.voice = audio
      transceiver.direction = 'sendrecv'
      await transceiver.sender.replaceTrack(audio)
    }
    await pc.setLocalDescription(await pc.createAnswer())
    await new Promise<void>((resolve) => {
      if (pc.iceGatheringState === 'complete') {
        resolve()
        return
      }
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') {
          resolve()
        }
      })
    })
    return { sdp: pc.localDescription?.sdp ?? '', type: 'answer' as const, pc_id: 'fake-ea' }
  }, offer)
}

const CALL_ENDED = { error: { title: 'The call ended', detail: 'The EA ended this call; call again' } }

/** Routes the EA offer to a fake bot in the page and records every offer the page posts. */
export async function fakeEa(page: Page): Promise<{ offers: Request[]; endSession: () => void }> {
  const offers: Request[] = []
  let ended = false
  await page.route('**/api/ea/offer', async (route) => {
    const request = route.request()
    if (request.method() !== 'POST') {
      await route.fulfill({ json: { status: 'success' } })
      return
    }
    offers.push(request)
    const { sdp, pc_id: pcId } = request.postDataJSON() as { sdp: string; pc_id?: string | null }
    if (ended && typeof pcId === 'string') {
      await route.fulfill({ status: 410, json: CALL_ENDED })
      return
    }
    try {
      await route.fulfill({ json: await answerInPage(page, sdp) })
    } catch (e) {
      if (!page.isClosed()) {
        throw e
      }
      await route.abort().catch(() => undefined)
    }
  })
  return {
    offers,
    endSession: () => {
      ended = true
    },
  }
}

/** The microphone audio the fake bot has received so far: packets and total energy. */
export async function botHeard(page: Page): Promise<{ packets: number; energy: number }> {
  return page.evaluate(async () => {
    const stats = (await (window as FakeWindow).fakeEa?.pc?.getStats()) ?? new Map()
    for (const stat of stats.values() as IterableIterator<Record<string, unknown>>) {
      if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
        return { packets: Number(stat.packetsReceived ?? 0), energy: (window as FakeWindow).fakeEa?.heard ?? 0 }
      }
    }
    return { packets: 0, energy: 0 }
  })
}

/** Stops or resumes the bot's audio, as a network path that carries nothing does. */
export async function botSends(page: Page, on: boolean): Promise<void> {
  await page.evaluate(async (send) => {
    const bot = (window as FakeWindow).fakeEa
    await bot?.pc?.getTransceivers()[0]?.sender.replaceTrack(send ? (bot.voice ?? null) : null)
  }, on)
}

/** Closes the fake bot's peer connection, as the EA does when a call's path or session ends. */
export async function botDrops(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as FakeWindow).fakeEa?.pc?.close()
  })
}

export async function botSays(page: Page, type: string, data?: unknown): Promise<void> {
  await page.evaluate(
    ([kind, payload]) => {
      ;(window as FakeWindow).fakeEa?.channel?.send(JSON.stringify({ label: 'rtvi-ai', type: kind, data: payload }))
    },
    [type, data] as const,
  )
}

/** Leaves the call as the bot does when it ends one, with a signalling message. */
export async function botLeaves(page: Page): Promise<void> {
  await page.evaluate(() => {
    const left = { type: 'signalling', message: { type: 'peerLeft' } }
    ;(window as FakeWindow).fakeEa?.channel?.send(JSON.stringify(left))
  })
}

export async function botPings(page: Page): Promise<number[]> {
  return page.evaluate(() => (window as FakeWindow).fakeEa?.pings ?? [])
}

export async function botClosed(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as FakeWindow).fakeEa?.closed === true)
}

export async function botReceived(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as FakeWindow).fakeEa?.received ?? [])
}

/** One typed message the fake chat bot received, and the way to answer it. */
interface ChatTurn {
  text: string
  timezone: string | undefined
  send: (event: EaChatEvent) => void
  end: () => void
  /** Resolves when the page stops listening before the reply ends. */
  closed: Promise<void>
}

export interface FakeChat {
  /** The next message the page sends, once it arrives. */
  next: () => Promise<ChatTurn>
  close: () => Promise<void>
}

/** A chat bot on a local port behind the page's /api/ea/chat; each reply is up to the test. */
export async function fakeEaChat(page: Page): Promise<FakeChat> {
  const waiting: ((turn: ChatTurn) => void)[] = []
  const queued: ChatTurn[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as EaChatInput
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      res.flushHeaders()
      let ended = false
      const turn: ChatTurn = {
        text: body.text,
        timezone: body.requestData?.timezone,
        send: (event) => {
          const { type, ...data } = event
          res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
        },
        end: () => {
          ended = true
          res.end()
        },
        closed: new Promise((resolve) => {
          res.on('close', () => {
            if (!ended) {
              resolve()
            }
          })
        }),
      }
      const taker = waiting.shift()
      if (taker === undefined) {
        queued.push(turn)
      } else {
        taker(turn)
      }
    })
  })
  const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port)
    })
  })
  await page.route('**/api/ea/chat', async (route) => route.continue({ url: `http://127.0.0.1:${String(port)}/chat` }))
  return {
    next: async () =>
      new Promise<ChatTurn>((resolve) => {
        const turn = queued.shift()
        if (turn === undefined) {
          waiting.push(resolve)
        } else {
          resolve(turn)
        }
      }),
    close: async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => {
          resolve()
        })
      }),
  }
}
