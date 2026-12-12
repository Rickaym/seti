import { deviceCallQuery, eaCallAnswer, type DeviceCall } from '@seti/shared'
import { Hono, type Context } from 'hono'
import { currentRequestSource } from '../access.js'
import { audit } from '../audit.js'
import { callHold, recordBeat, releaseHold } from '../call-hold.js'
import { EA_SOCKET } from '../config.js'
import { credential } from '../credentials.js'
import type { EaSocket } from '../ea-socket.js'
import { fail, ok, valid } from '../http.js'
import { rateLimiter } from '../rate-limit.js'
import { eaCall } from './ea.js'

const perDevice = rateLimiter(30, 60_000)

type HoldAction = 'start' | 'stop' | 'hangup'

const SUMMARY: Record<HoldAction, string> = {
  start: 'The Seti app began holding the EA call',
  stop: 'The Seti app stopped holding the EA call',
  hangup: 'Hung up the EA call from the Seti app',
}

interface Device {
  id: string
  name: string
}

/** The paired device behind this request, or the refusal; the app's routes answer nobody else. */
function deviceOf(c: Context): Device | Response {
  const source = currentRequestSource()
  if (source?.via !== 'device') {
    return fail(c, 403, 'Forbidden', 'Only the paired Seti app holds a call')
  }
  if (!perDevice.take(source.deviceId)) {
    return fail(c, 429, 'Too many requests', 'The app asked about the call too often')
  }
  return { id: source.deviceId, name: source.name }
}

async function record(action: HoldAction, device: Device): Promise<void> {
  await audit.record({
    actor: 'user',
    kind: 'ea.call_hold',
    subject_type: 'ea',
    summary: SUMMARY[action],
    detail: { action, device_id: device.id, device: device.name },
  })
}

/** API-22: the Android app's hold of an EA call, and the page's view of it. */
export function deviceCallRoutes(path: string = EA_SOCKET, token: string | null = credential('local-token-ea')): Hono {
  const socket: EaSocket = { path, token }
  const app = new Hono()
  app
    .get('/', valid('query', deviceCallQuery), async (c) => {
      const device = deviceOf(c)
      if (device instanceof Response) {
        return device
      }
      const answer = eaCallAnswer.safeParse(await eaCall(socket, 'GET'))
      if (!answer.success) {
        return fail(c, 503, 'EA is not running', 'The EA did not say whether a call is live')
      }
      const { notifies } = c.req.valid('query')
      const beat = {
        deviceId: device.id,
        device: device.name,
        notifies: notifies === undefined ? null : notifies === 'on',
      }
      if (recordBeat(beat)) {
        await record('start', device)
      }
      return ok(c, { live: answer.data.live } satisfies DeviceCall)
    })
    .post('/hangup', async (c) => {
      const device = deviceOf(c)
      if (device instanceof Response) {
        return device
      }
      await eaCall(socket, 'DELETE')
      releaseHold(device.id)
      await record('hangup', device)
      return ok(c, { live: false } satisfies DeviceCall)
    })
    .post('/release', async (c) => {
      const device = deviceOf(c)
      if (device instanceof Response) {
        return device
      }
      if (releaseHold(device.id)) {
        await record('stop', device)
      }
      return ok(c, { live: false } satisfies DeviceCall)
    })
    .get('/hold', (c) => ok(c, callHold()))
  return app
}
