import {
  deviceId as deviceSchema,
  awayInput,
  notifyScopeInput,
  notificationFocusInput,
  notificationSettingsInput,
  pushDeviceInput,
  pushDeviceParams,
  testNotificationInput,
} from '@seti/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { awayState, setAway } from '../away.js'
import { currentBrowserSession } from '../browser-session.js'
import { seeDecision, testDecision } from '../decision-push.js'
import { refuseAgent, userOnly } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'
import { requireStepUpWhileEnforced } from '../mods/consent-guard.js'
import {
  changeNotificationSettings,
  noteSeen,
  notificationStatus,
  removePushDevice,
  savePushDevice,
  sendTestNotification,
} from '../notifications.js'
import { changeNotifyScope } from '../notify-scope.js'
import { recordFocus } from '../presence.js'
import { authEnforced } from '../seti-auth.js'
import { pushDevices } from '../store/notifications.js'

/**
 * Re-pointing or removing push another browser turned on needs a fresh passkey check while
 * Require passkey is on, so a stolen session cannot silence the owner's phone; a browser's own
 * push, or a device with none yet, needs none. True when the write must then still find the
 * row unclaimed or the caller's, so nobody takes it between this check and the write.
 */
async function stepUpUnlessOwn(deviceId: string): Promise<boolean> {
  const holder = await pushDevices.sessionOf(deviceId)
  if (holder === undefined || (holder !== null && holder === currentBrowserSession())) {
    return authEnforced()
  }
  await requireStepUpWhileEnforced()
  return false
}

/** Push devices carry sign-in notices and alarms, so only the user's own browser changes them. */
const PUSH_DEVICES = 'change push devices'

export const notificationRoutes = new Hono()
  .get('/', async (c) => ok(c, await notificationStatus()))
  .put('/settings', validJson(notificationSettingsInput), async (c) => {
    const input = c.req.valid('json')
    const change = Object.fromEntries(Object.entries(input).filter(([, on]) => on !== undefined))
    return ok(c, await changeNotificationSettings(change))
  })
  .put(
    '/devices/:device_id',
    userOnly(PUSH_DEVICES),
    valid('param', pushDeviceParams),
    validJson(pushDeviceInput),
    async (c) => {
      const deviceId = c.req.valid('param').device_id
      const ownOnly = await stepUpUnlessOwn(deviceId)
      return ok(c, await savePushDevice(deviceId, c.req.valid('json'), currentBrowserSession(), ownOnly))
    },
  )
  .delete('/devices/:device_id', userOnly(PUSH_DEVICES), valid('param', pushDeviceParams), async (c) => {
    const deviceId = c.req.valid('param').device_id
    const ownOnly = await stepUpUnlessOwn(deviceId)
    await removePushDevice(deviceId, currentBrowserSession(), ownOnly)
    return c.body(null, 204)
  })
  .put(
    '/devices/:device_id/scope',
    userOnly(PUSH_DEVICES),
    valid('param', pushDeviceParams),
    validJson(notifyScopeInput),
    async (c) => {
      const id = c.req.valid('param').device_id
      const change = c.req.valid('json')
      if (change.requests !== undefined || change.private_requests !== undefined || change.all_requests !== undefined) {
        await stepUpUnlessOwn(id)
      }
      return ok(c, await changeNotifyScope(id, change))
    },
  )
  .put('/focus', validJson(notificationFocusInput), (c) => {
    const report = c.req.valid('json')
    recordFocus(report)
    if (report.active || report.agents.length > 0) {
      noteSeen(report.device_id)
    }
    return c.body(null, 204)
  })
  .get('/away', async (c) => {
    refuseAgent("read the user's Away settings")
    return ok(c, await awayState())
  })
  .put('/away', validJson(awayInput), async (c) => ok(c, await setAway(c.req.valid('json'))))
  .post(
    '/requests/seen',
    userOnly('report a request seen'),
    validJson(
      z.object({
        tag: z.string().regex(/^(decision-[A-Za-z0-9_-]{43}|test-[a-f0-9-]{36})$/),
        device_id: deviceSchema.optional(),
        opened: z.boolean().optional(),
      }),
    ),
    async (c) => {
      const { tag, opened, device_id } = c.req.valid('json')
      await seeDecision(tag, opened === true, device_id)
      return c.body(null, 204)
    },
  )
  .post('/test', validJson(testNotificationInput), async (c) => {
    const input = c.req.valid('json')
    if (input.request === true) {
      refuseAgent('test a request notification')
      return ok(c, await testDecision(input.device_id))
    }
    return ok(c, await sendTestNotification(input.device_id))
  })
